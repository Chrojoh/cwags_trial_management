-- A class package grants one free round per class across the full trial or
-- league. A class scheduled on more than one day remains one class identity;
-- individual rounds remain separate for the "every offered round" threshold.

begin;

create or replace function public.recalculate_handler_seminar_class_bundle(
  p_trial_id uuid,
  p_handler_key text
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  s public.trial_seminars%rowtype;
  r public.trial_seminar_registrations%rowtype;
  billing uuid;
  run_count integer:=0;
  subtotal numeric:=0;
  free_total numeric:=0;
  pct_discount numeric:=0;
  total_discount numeric:=0;
  threshold integer:=0;
begin
  select * into s from public.trial_seminars where trial_id=p_trial_id and is_enabled;
  if not found then return jsonb_build_object('enabled',false); end if;
  select * into r from public.trial_seminar_registrations
   where seminar_id=s.id and handler_key=p_handler_key;
  select id into billing from public.entries
   where trial_id=p_trial_id
     and (case when cwags_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{2}$'
          then left(cwags_number,7) else lower(coalesce(handler_email,'')) end)=p_handler_key
   order by submitted_at nulls last,created_at,id limit 1;
  if billing is null then return jsonb_build_object('enabled',true,'reason','ENTRY_NOT_FOUND'); end if;

  update public.entries set seminar_fee=0,seminar_discount=0
   where trial_id=p_trial_id
     and (case when cwags_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{2}$'
          then left(cwags_number,7) else lower(coalesce(handler_email,'')) end)=p_handler_key;

  if r.id is null or r.status<>'registered' then
    return jsonb_build_object('enabled',true,'qualified',false);
  end if;
  update public.entries
     set seminar_fee=coalesce(r.seminar_fee,0),
         seminar_discount=case when s.class_bundle_enabled then 0 else coalesce(r.applied_trial_discount,0) end
   where id=billing;
  if not s.class_bundle_enabled then
    return jsonb_build_object('enabled',false,'seat_type',r.seat_type);
  end if;
  if r.seat_type<>'handler' then
    return jsonb_build_object('enabled',true,'qualified',false,'seat_type',r.seat_type);
  end if;

  with active as (
    select
      es.id,
      -- Do not use trial_class id: it is day-specific. This key makes the
      -- same C-WAGS class on multiple days one free-class group.
      concat_ws('|', lower(coalesce(tc.class_type,'')), lower(coalesce(tc.class_name,'')),
        lower(coalesce(tc.class_level,'')), lower(coalesce(tc.games_subclass,''))) as class_identity,
      coalesce(es.fee,0) fee,
      row_number() over (
        partition by lower(coalesce(tc.class_type,'')), lower(coalesce(tc.class_name,'')),
          lower(coalesce(tc.class_level,'')), lower(coalesce(tc.games_subclass,''))
        order by coalesce(es.fee,0) desc, td.trial_date asc, tr.round_number asc, es.id
      ) rn
    from public.entry_selections es
    join public.entries e on e.id=es.entry_id
    join public.trial_rounds tr on tr.id=es.trial_round_id
    join public.trial_classes tc on tc.id=tr.trial_class_id
    join public.trial_days td on td.id=tc.trial_day_id
    where e.trial_id=p_trial_id
      and (case when e.cwags_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{2}$'
           then left(e.cwags_number,7) else lower(coalesce(e.handler_email,'')) end)=p_handler_key
      and lower(coalesce(es.entry_status,'entered')) not in ('waitlisted','withdrawn','cancelled','deleted')
  )
  select count(*),coalesce(sum(fee),0),coalesce(sum(fee) filter(where rn=1),0)
    into run_count,subtotal,free_total from active;
  threshold:=case when s.class_bundle_qualification_mode='all_eligible_rounds' then (
    select count(*) from public.trial_rounds tr join public.trial_classes tc on tc.id=tr.trial_class_id
      join public.trial_days td on td.id=tc.trial_day_id where td.trial_id=p_trial_id
  ) else s.class_bundle_required_runs end;
  if run_count>=threshold then
    pct_discount:=round(greatest(0,subtotal-free_total)*s.class_bundle_remaining_percent/100,2);
  end if;
  total_discount:=free_total+pct_discount;
  update public.entries set seminar_discount=total_discount where id=billing;
  return jsonb_build_object('enabled',true,'run_count',run_count,'free_class_discount',free_total,
    'threshold_discount',pct_discount,'total_discount',total_discount,'threshold_met',run_count>=threshold);
end;
$$;

revoke all on function public.recalculate_handler_seminar_class_bundle(uuid,text) from public,anon,authenticated;
grant execute on function public.recalculate_handler_seminar_class_bundle(uuid,text) to service_role;

commit;
