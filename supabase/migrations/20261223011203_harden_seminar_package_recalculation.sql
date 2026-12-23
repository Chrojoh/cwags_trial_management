-- Keep the admin-only seminar class package consistent with every safe
-- selection-changing path. This migration deliberately does not add triggers:
-- routine scoring remains completely outside pricing, and trials without an
-- explicitly enabled class package perform no package writes.

begin;

-- This is intentionally a pricing-only calculation. Its callers perform the
-- ordinary variable-deal recalculation once afterwards; nesting that call here
-- formerly made the order of recalculation depend on the route used.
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
  if not found or not s.class_bundle_enabled then
    return jsonb_build_object('enabled',false);
  end if;

  select * into r from public.trial_seminar_registrations
   where seminar_id=s.id and handler_key=p_handler_key;
  select id into billing from public.entries
   where trial_id=p_trial_id
     and (case when cwags_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{2}$'
          then left(cwags_number,7) else lower(coalesce(handler_email,'')) end)=p_handler_key
   order by submitted_at nulls last,created_at,id limit 1;
  if billing is null then
    return jsonb_build_object('enabled',true,'reason','ENTRY_NOT_FOUND');
  end if;

  -- Remove only values previously owned by this opt-in package, before
  -- determining the handler's current active selections.
  update public.entries
     set seminar_fee=0, seminar_discount=0
   where trial_id=p_trial_id
     and (case when cwags_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{2}$'
          then left(cwags_number,7) else lower(coalesce(handler_email,'')) end)=p_handler_key;

  if r.id is null or r.status<>'registered' or r.seat_type<>'handler' then
    return jsonb_build_object('enabled',true,'qualified',false);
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

  threshold := case
    when s.class_bundle_qualification_mode='all_eligible_rounds' then (
      select count(*) from public.trial_rounds tr
      join public.trial_classes tc on tc.id=tr.trial_class_id
      join public.trial_days td on td.id=tc.trial_day_id
      where td.trial_id=p_trial_id
    )
    else s.class_bundle_required_runs
  end;
  if run_count >= threshold then
    pct_discount:=round(greatest(0,subtotal-free_total)*s.class_bundle_remaining_percent/100,2);
  end if;
  total_discount:=free_total+pct_discount;
  update public.entries
     set seminar_fee=coalesce(r.seminar_fee,0), seminar_discount=total_discount
   where id=billing;
  return jsonb_build_object(
    'enabled',true,'run_count',run_count,'free_class_discount',free_total,
    'threshold_discount',pct_discount,'total_discount',total_discount,
    'threshold_met',run_count >= threshold
  );
end;
$$;

-- A pricing calculation changes amount_owed. Refresh the existing payment
-- ledger summary afterwards so a genuine credit shows as "overpaid" rather
-- than retaining a stale "paid" label. Payment rows themselves are never
-- created, altered, or removed here.
create or replace function public.recalculate_handler_variable_pricing(
  p_trial_id uuid,
  p_handler_key text
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  v_entry record;
  v_deal record;
  v_billing_entry_id uuid;
  v_handler_base numeric := 0;
  v_base numeric;
  v_count integer;
  v_reward numeric;
  v_best_reward numeric;
  v_best jsonb;
  v_stack_reward numeric;
  v_applied jsonb;
  v_qualifies boolean;
  v_total numeric;
  v_entry_count integer := 0;
begin
  if coalesce(trim(p_handler_key), '') = '' then raise exception 'HANDLER_KEY_REQUIRED'; end if;
  select e.id into v_billing_entry_id from public.entries e
   where e.trial_id=p_trial_id
     and (case when e.cwags_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{2}$'
          then left(e.cwags_number,7) else lower(coalesce(e.handler_email,'')) end)=p_handler_key
   order by e.submitted_at nulls last,e.created_at,e.id limit 1;
  if v_billing_entry_id is null then raise exception 'ENTRY_NOT_FOUND'; end if;

  select coalesce(sum(es.fee),0) into v_handler_base
  from public.entry_selections es join public.entries e on e.id=es.entry_id
  where e.trial_id=p_trial_id
    and (case when e.cwags_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{2}$'
         then left(e.cwags_number,7) else lower(coalesce(e.handler_email,'')) end)=p_handler_key
    and lower(coalesce(es.entry_status,'entered')) not in ('waitlisted','withdrawn','cancelled','deleted');

  for v_entry in
    select e.id,e.submitted_at,e.fees_waived,e.seminar_fee,e.seminar_discount
    from public.entries e where e.trial_id=p_trial_id
      and (case when e.cwags_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{2}$'
           then left(e.cwags_number,7) else lower(coalesce(e.handler_email,'')) end)=p_handler_key
  loop
    select coalesce(sum(es.fee),0) into v_base from public.entry_selections es
     where es.entry_id=v_entry.id
       and lower(coalesce(es.entry_status,'entered')) not in ('waitlisted','withdrawn','cancelled','deleted');
    v_best_reward:=0; v_best:=null; v_stack_reward:=0; v_applied:='[]'::jsonb;
    for v_deal in
      select * from public.trial_pricing_deals
       where trial_id=p_trial_id and is_enabled order by priority desc,created_at
    loop
      if v_deal.applies_to='handler' and v_entry.id<>v_billing_entry_id then continue; end if;
      v_qualifies:=false; v_count:=0;
      if v_deal.qualification_type='early_entry' then
        v_qualifies:=v_entry.submitted_at<=v_deal.deadline_at;
      elsif v_deal.qualification_type='seminar' then
        select exists(select 1 from public.trial_seminar_registrations r
          join public.trial_seminars s on s.id=r.seminar_id
          where s.trial_id=p_trial_id and r.handler_key=p_handler_key and r.status='registered') into v_qualifies;
      else
        select count(*) into v_count from public.entry_selections es
        join public.entries counted_entry on counted_entry.id=es.entry_id
        join public.trial_rounds tr on tr.id=es.trial_round_id
        join public.trial_classes tc on tc.id=tr.trial_class_id
        join public.trial_days td on td.id=tc.trial_day_id
        where counted_entry.trial_id=p_trial_id
          and (case when v_deal.applies_to='handler'
               then (case when counted_entry.cwags_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{2}$'
                     then left(counted_entry.cwags_number,7) else lower(coalesce(counted_entry.handler_email,'')) end)=p_handler_key
               else counted_entry.id=v_entry.id end)
          and lower(coalesce(es.entry_status,'entered')) not in ('waitlisted','withdrawn','cancelled','deleted')
          and (v_deal.count_feo or lower(coalesce(es.entry_type,'regular'))<>'feo')
          and (v_deal.qualification_type not in ('class_runs') or coalesce(array_length(v_deal.class_ids,1),0)>0 and tc.id=any(v_deal.class_ids))
          and (v_deal.qualification_type not in ('day_runs') or coalesce(array_length(v_deal.day_numbers,1),0)>0 and td.day_number=any(v_deal.day_numbers));
        v_qualifies:=v_count>=coalesce(v_deal.required_count,1);
      end if;
      if not v_qualifies then continue; end if;
      v_reward:=case when v_deal.reward_type='percent'
        then round((case when v_deal.applies_to='handler' then v_handler_base else v_base end)*v_deal.reward_value/100,2)
        else v_deal.reward_value end;
      v_reward:=greatest(0,least(v_reward,case when v_deal.applies_to='handler' then v_handler_base else v_base end));
      if v_deal.allow_stacking then
        v_stack_reward:=v_stack_reward+v_reward;
        v_applied:=v_applied||jsonb_build_array(jsonb_build_object('id',v_deal.id,'name',v_deal.name,'discount',v_reward));
      elsif v_reward>v_best_reward then
        v_best_reward:=v_reward;
        v_best:=jsonb_build_object('id',v_deal.id,'name',v_deal.name,'discount',v_reward);
      end if;
    end loop;
    if v_best is not null then v_applied:=v_applied||jsonb_build_array(v_best); end if;
    v_reward:=least(v_stack_reward+v_best_reward,case when v_entry.id=v_billing_entry_id then v_handler_base else v_base end);
    v_total:=greatest(0,v_base+coalesce(v_entry.seminar_fee,0)-coalesce(v_entry.seminar_discount,0)-v_reward);
    update public.entries set variable_discount=v_reward,applied_pricing_deals=v_applied,total_fee=v_total,
      amount_owed=case when fees_waived then 0 else v_total end where id=v_entry.id;
    if to_regprocedure('public.refresh_entry_payment_summary(uuid)') is not null then
      perform public.refresh_entry_payment_summary(v_entry.id);
    end if;
    v_entry_count:=v_entry_count+1;
  end loop;
  return jsonb_build_object('billing_entry_id',v_billing_entry_id,'entries_recalculated',v_entry_count);
end;
$$;

-- Every server-side mutation that already uses the parent-summary path now
-- invokes the opt-in package first, then other optional pricing. No package is
-- evaluated by score entry, score editing, running-order edits, or exports.
create or replace function public.recalculate_parent_entry_summary(p_entry_id uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  v_trial_id uuid;
  v_current_status text;
  v_parent_status text;
  v_total_count integer;
  v_active_count integer;
  v_waitlisted_count integer;
  v_total_fee numeric;
  v_amount_paid numeric;
  v_amount_owed numeric;
  v_fees_waived boolean;
  v_handler_key text;
  v_result jsonb;
begin
  select trial_id,entry_status,coalesce(amount_paid,0),coalesce(fees_waived,false),
    case when cwags_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{2}$'
      then left(cwags_number,7) else lower(coalesce(handler_email,'')) end
  into v_trial_id,v_current_status,v_amount_paid,v_fees_waived,v_handler_key
  from public.entries where id=p_entry_id for update;
  if not found then raise exception using errcode='P0001',message='ENTRY_NOT_FOUND'; end if;
  if not public.uses_forward_entry_summary_model(v_trial_id) then
    return jsonb_build_object('entryId',p_entry_id,'entryStatus',v_current_status,'excluded',true,'reason','TRIAL_USES_LEGACY_ENTRY_SUMMARY_MODEL');
  end if;
  select count(*),count(*) filter(where lower(coalesce(entry_status,''))<>'withdrawn'),
    count(*) filter(where lower(coalesce(entry_status,''))='waitlisted'),
    coalesce(sum(fee) filter(where lower(coalesce(entry_status,'')) not in ('waitlisted','withdrawn')),0)
  into v_total_count,v_active_count,v_waitlisted_count,v_total_fee
  from public.entry_selections where entry_id=p_entry_id;
  v_parent_status:=case
    when v_total_count=0 then v_current_status
    when v_active_count=0 then 'withdrawn'
    when lower(coalesce(v_current_status,''))='no_show' then v_current_status
    when v_active_count=v_waitlisted_count then case when lower(coalesce(v_current_status,'')) in ('submitted','confirmed') then lower(v_current_status) else 'submitted' end
    when lower(coalesce(v_current_status,'')) in ('submitted','confirmed') then v_current_status
    else 'confirmed' end;
  v_amount_owed:=case when v_fees_waived then v_amount_paid else v_total_fee end;
  update public.entries set entry_status=v_parent_status,total_fee=v_total_fee,amount_owed=v_amount_owed where id=p_entry_id;
  if v_handler_key<>'' and to_regprocedure('public.recalculate_handler_seminar_class_bundle(uuid,text)') is not null then
    perform public.recalculate_handler_seminar_class_bundle(v_trial_id,v_handler_key);
  end if;
  if v_handler_key<>'' and to_regprocedure('public.recalculate_handler_variable_pricing(uuid,text)') is not null then
    perform public.recalculate_handler_variable_pricing(v_trial_id,v_handler_key);
  elsif to_regprocedure('public.refresh_entry_payment_summary(uuid)') is not null then
    perform public.refresh_entry_payment_summary(p_entry_id);
  end if;
  select jsonb_build_object('entryId',id,'entryStatus',entry_status,'totalFee',total_fee,'amountOwed',amount_owed)
    into v_result from public.entries where id=p_entry_id;
  return v_result;
end;
$$;

revoke all on function public.recalculate_handler_seminar_class_bundle(uuid,text),
  public.recalculate_handler_variable_pricing(uuid,text),
  public.recalculate_parent_entry_summary(uuid) from public,anon,authenticated;
grant execute on function public.recalculate_handler_seminar_class_bundle(uuid,text),
  public.recalculate_handler_variable_pricing(uuid,text),
  public.recalculate_parent_entry_summary(uuid) to service_role;

commit;
