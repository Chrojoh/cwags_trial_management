-- A C-WAGS seminar attendee's chosen seat replaces the seminar charge on the
-- handler account. Handler seats may earn the class package; audit seats use
-- the audit fee and do not receive the handler-only run package.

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

  -- A registered audit seat is billed at its audit price, but does not earn
  -- the handler-only free-class / all-round package.  The older fixed seminar
  -- offer remains intact when the newer class package is disabled.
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
    select es.id,tc.id class_id,coalesce(es.fee,0) fee,
      row_number() over(partition by tc.id order by coalesce(es.fee,0) desc,es.id) rn
    from public.entry_selections es
    join public.entries e on e.id=es.entry_id
    join public.trial_rounds tr on tr.id=es.trial_round_id
    join public.trial_classes tc on tc.id=tr.trial_class_id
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

-- Reconcile account pricing within the same transaction as a secretary's
-- cancel, restore, or seat-type change. No payment transaction is created or
-- edited; an existing payment can therefore become an explicit credit.
create or replace function public.manage_trial_seminar_registration(
  p_registration_id uuid,
  p_action text,
  p_seat_type text default null,
  p_payment_status text default null,
  p_payment_note text default null,
  p_admin_note text default null
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  r public.trial_seminar_registrations%rowtype;
  s public.trial_seminars%rowtype;
  v_seat text;
  v_cap integer;
  v_used integer;
  v_status text;
  v_result jsonb;
begin
  select * into r from public.trial_seminar_registrations where id=p_registration_id for update;
  if not found then raise exception 'SEMINAR_REGISTRATION_NOT_FOUND'; end if;
  select * into s from public.trial_seminars where id=r.seminar_id for update;
  if not found then raise exception 'SEMINAR_NOT_FOUND'; end if;
  if p_action not in ('cancel','restore','change_seat','update') then raise exception 'INVALID_SEMINAR_ACTION'; end if;
  v_seat:=coalesce(nullif(p_seat_type,''),r.seat_type);
  if v_seat not in ('handler','audit') then raise exception 'INVALID_SEAT_TYPE'; end if;
  if p_action='cancel' then
    update public.trial_seminar_registrations
       set status='cancelled',cancelled_at=now(),seminar_fee=0,
           payment_status=coalesce(p_payment_status,payment_status),
           payment_note=coalesce(p_payment_note,payment_note),
           admin_note=coalesce(p_admin_note,admin_note),updated_at=now()
     where id=r.id;
  else
    v_cap:=case when v_seat='handler' then s.handler_capacity else s.audit_capacity end;
    select count(*) into v_used from public.trial_seminar_registrations
     where seminar_id=s.id and seat_type=v_seat and status='registered' and id<>r.id;
    v_status:=case when v_cap is not null and v_used>=v_cap then 'waitlisted' else 'registered' end;
    update public.trial_seminar_registrations
       set seat_type=v_seat,status=v_status,cancelled_at=null,
           seminar_fee=case when v_status='registered' then case when v_seat='handler' then s.handler_fee else s.audit_fee end else 0 end,
           payment_status=coalesce(p_payment_status,payment_status),
           payment_note=coalesce(p_payment_note,payment_note),
           admin_note=coalesce(p_admin_note,admin_note),updated_at=now()
     where id=r.id;
  end if;

  perform public.recalculate_handler_seminar_class_bundle(r.trial_id,r.handler_key);
  perform public.recalculate_handler_variable_pricing(r.trial_id,r.handler_key);
  select jsonb_build_object('id',id,'status',status,'seat_type',seat_type,
    'payment_status',payment_status,'seminar_fee',seminar_fee)
    into v_result from public.trial_seminar_registrations where id=r.id;
  return v_result;
end;
$$;

revoke all on function public.recalculate_handler_seminar_class_bundle(uuid,text),
  public.manage_trial_seminar_registration(uuid,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.recalculate_handler_seminar_class_bundle(uuid,text),
  public.manage_trial_seminar_registration(uuid,text,text,text,text,text) to service_role;

commit;
