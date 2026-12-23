begin;

alter table public.trial_seminars
  add column if not exists class_bundle_enabled boolean not null default false,
  add column if not exists class_bundle_qualification_mode text not null default 'all_eligible_rounds' check (class_bundle_qualification_mode in ('all_eligible_rounds','minimum_runs')),
  add column if not exists class_bundle_required_runs integer not null default 9 check (class_bundle_required_runs > 0),
  add column if not exists class_bundle_remaining_percent numeric(5,2) not null default 50 check (class_bundle_remaining_percent between 0 and 100);

-- Applies one free highest-priced active run in each class, then the configured
-- percentage to the remaining active run fees when the handler reaches the threshold.
create or replace function public.recalculate_handler_seminar_class_bundle(p_trial_id uuid, p_handler_key text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare s public.trial_seminars%rowtype; r public.trial_seminar_registrations%rowtype;
  billing uuid; run_count integer:=0; subtotal numeric:=0; free_total numeric:=0; pct_discount numeric:=0; total_discount numeric:=0;
begin
  select * into s from public.trial_seminars where trial_id=p_trial_id and is_enabled;
  if not found then return jsonb_build_object('enabled',false); end if;
  -- Existing seminars and every trial without this explicitly enabled package
  -- must be completely untouched by this new calculation.
  if not s.class_bundle_enabled then return jsonb_build_object('enabled',false); end if;
  select * into r from public.trial_seminar_registrations where seminar_id=s.id and handler_key=p_handler_key;
  select id into billing from public.entries where trial_id=p_trial_id and (case when cwags_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{2}$' then left(cwags_number,7) else lower(coalesce(handler_email,'')) end)=p_handler_key order by submitted_at nulls last,created_at,id limit 1;
  if billing is null then return jsonb_build_object('enabled',false,'reason','ENTRY_NOT_FOUND'); end if;
  update public.entries set seminar_fee=0,seminar_discount=0 where trial_id=p_trial_id and (case when cwags_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{2}$' then left(cwags_number,7) else lower(coalesce(handler_email,'')) end)=p_handler_key;
  if r.id is null or r.status<>'registered' or r.seat_type<>'handler' then return jsonb_build_object('enabled',s.class_bundle_enabled,'qualified',false); end if;
  with active as (
    select es.id,tc.id class_id,coalesce(es.fee,0) fee,row_number() over(partition by tc.id order by coalesce(es.fee,0) desc,es.id) rn
    from public.entry_selections es join public.entries e on e.id=es.entry_id join public.trial_rounds tr on tr.id=es.trial_round_id join public.trial_classes tc on tc.id=tr.trial_class_id
    where e.trial_id=p_trial_id and (case when e.cwags_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{2}$' then left(e.cwags_number,7) else lower(coalesce(e.handler_email,'')) end)=p_handler_key and lower(coalesce(es.entry_status,'entered')) not in ('waitlisted','withdrawn','cancelled','deleted')
  ) select count(*),coalesce(sum(fee),0),coalesce(sum(fee) filter(where rn=1),0) into run_count,subtotal,free_total from active;
  if run_count >= (case when s.class_bundle_qualification_mode='all_eligible_rounds' then (select count(*) from public.trial_rounds tr join public.trial_classes tc on tc.id=tr.trial_class_id join public.trial_days td on td.id=tc.trial_day_id where td.trial_id=p_trial_id) else s.class_bundle_required_runs end) then
    pct_discount:=round(greatest(0,subtotal-free_total)*s.class_bundle_remaining_percent/100,2);
  end if;
  total_discount:=free_total+pct_discount;
  update public.entries set seminar_fee=coalesce(r.seminar_fee,0),seminar_discount=total_discount where id=billing;
  if to_regprocedure('public.recalculate_handler_variable_pricing(uuid,text)') is not null then perform public.recalculate_handler_variable_pricing(p_trial_id,p_handler_key); end if;
  return jsonb_build_object('enabled',s.class_bundle_enabled,'run_count',run_count,'free_class_discount',free_total,'threshold_discount',pct_discount,'total_discount',total_discount,'threshold_met',run_count >= (case when s.class_bundle_qualification_mode='all_eligible_rounds' then (select count(*) from public.trial_rounds tr join public.trial_classes tc on tc.id=tr.trial_class_id join public.trial_days td on td.id=tc.trial_day_id where td.trial_id=p_trial_id) else s.class_bundle_required_runs end));
end; $$;

revoke all on function public.recalculate_handler_seminar_class_bundle(uuid,text) from public,anon,authenticated;
grant execute on function public.recalculate_handler_seminar_class_bundle(uuid,text) to service_role;

-- Deliberately no entry_selections trigger is installed here.  A generic trigger
-- would execute on every existing trial's selections, including trials that have
-- no seminar.  The public-entry mutation will call this server-only function
-- explicitly, in the same transaction as its selection change, when (and only
-- when) an administrator has enabled this package for that trial.

commit;
