begin;

alter table public.entries
  add column if not exists variable_discount numeric(10,2) not null default 0,
  add column if not exists applied_pricing_deals jsonb not null default '[]'::jsonb;

create or replace function public.recalculate_handler_variable_pricing(
  p_trial_id uuid,
  p_handler_key text
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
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
  if coalesce(trim(p_handler_key), '') = '' then
    raise exception 'HANDLER_KEY_REQUIRED';
  end if;

  select e.id into v_billing_entry_id
  from public.entries e
  where e.trial_id = p_trial_id
    and (case when e.cwags_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{2}$' then left(e.cwags_number, 7) else lower(coalesce(e.handler_email, '')) end) = p_handler_key
  order by e.submitted_at nulls last, e.created_at, e.id
  limit 1;

  if v_billing_entry_id is null then raise exception 'ENTRY_NOT_FOUND'; end if;

  select coalesce(sum(es.fee), 0) into v_handler_base
  from public.entry_selections es
  join public.entries e on e.id = es.entry_id
  where e.trial_id = p_trial_id
    and (case when e.cwags_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{2}$' then left(e.cwags_number, 7) else lower(coalesce(e.handler_email, '')) end) = p_handler_key
    and lower(coalesce(es.entry_status, 'entered')) not in ('waitlisted', 'withdrawn', 'cancelled', 'deleted');

  for v_entry in
    select e.id, e.submitted_at, e.fees_waived, e.amount_paid, e.seminar_fee, e.seminar_discount
    from public.entries e
    where e.trial_id = p_trial_id
      and (case when e.cwags_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{2}$' then left(e.cwags_number, 7) else lower(coalesce(e.handler_email, '')) end) = p_handler_key
  loop
    select coalesce(sum(es.fee), 0) into v_base
    from public.entry_selections es
    where es.entry_id = v_entry.id
      and lower(coalesce(es.entry_status, 'entered')) not in ('waitlisted', 'withdrawn', 'cancelled', 'deleted');

    v_best_reward := 0; v_best := null; v_stack_reward := 0; v_applied := '[]'::jsonb;
    for v_deal in
      select * from public.trial_pricing_deals
      where trial_id = p_trial_id and is_enabled
      order by priority desc, created_at
    loop
      if v_deal.applies_to = 'handler' and v_entry.id <> v_billing_entry_id then continue; end if;
      v_qualifies := false; v_count := 0;

      if v_deal.qualification_type = 'early_entry' then
        v_qualifies := v_entry.submitted_at <= v_deal.deadline_at;
      elsif v_deal.qualification_type = 'seminar' then
        select exists(select 1 from public.trial_seminar_registrations r join public.trial_seminars s on s.id = r.seminar_id where s.trial_id = p_trial_id and r.handler_key = p_handler_key and r.status = 'registered') into v_qualifies;
      else
        select count(*) into v_count
        from public.entry_selections es
        join public.entries counted_entry on counted_entry.id = es.entry_id
        join public.trial_rounds tr on tr.id = es.trial_round_id
        join public.trial_classes tc on tc.id = tr.trial_class_id
        join public.trial_days td on td.id = tc.trial_day_id
        where counted_entry.trial_id = p_trial_id
          and (case when v_deal.applies_to = 'handler' then (case when counted_entry.cwags_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{2}$' then left(counted_entry.cwags_number, 7) else lower(coalesce(counted_entry.handler_email, '')) end) = p_handler_key else counted_entry.id = v_entry.id end)
          and lower(coalesce(es.entry_status, 'entered')) not in ('waitlisted', 'withdrawn', 'cancelled', 'deleted')
          and (v_deal.count_feo or lower(coalesce(es.entry_type, 'regular')) <> 'feo')
          and (v_deal.qualification_type not in ('class_runs') or coalesce(array_length(v_deal.class_ids, 1), 0) > 0 and tc.id = any(v_deal.class_ids))
          and (v_deal.qualification_type not in ('day_runs') or coalesce(array_length(v_deal.day_numbers, 1), 0) > 0 and td.day_number = any(v_deal.day_numbers));
        v_qualifies := v_count >= coalesce(v_deal.required_count, 1);
      end if;

      if not v_qualifies then continue; end if;
      v_reward := case when v_deal.reward_type = 'percent' then round((case when v_deal.applies_to = 'handler' then v_handler_base else v_base end) * v_deal.reward_value / 100, 2) else v_deal.reward_value end;
      v_reward := greatest(0, least(v_reward, case when v_deal.applies_to = 'handler' then v_handler_base else v_base end));
      if v_deal.allow_stacking then
        v_stack_reward := v_stack_reward + v_reward;
        v_applied := v_applied || jsonb_build_array(jsonb_build_object('id', v_deal.id, 'name', v_deal.name, 'discount', v_reward));
      elsif v_reward > v_best_reward then
        v_best_reward := v_reward;
        v_best := jsonb_build_object('id', v_deal.id, 'name', v_deal.name, 'discount', v_reward);
      end if;
    end loop;
    if v_best is not null then v_applied := v_applied || jsonb_build_array(v_best); end if;
    v_reward := least(v_stack_reward + v_best_reward, case when v_entry.id = v_billing_entry_id then v_handler_base else v_base end);
    v_total := greatest(0, v_base + coalesce(v_entry.seminar_fee, 0) - coalesce(v_entry.seminar_discount, 0) - v_reward);
    update public.entries
    set variable_discount = v_reward,
        applied_pricing_deals = v_applied,
        total_fee = v_total,
        amount_owed = case when fees_waived then 0 else v_total end
    where id = v_entry.id;
    v_entry_count := v_entry_count + 1;
  end loop;

  return jsonb_build_object('billing_entry_id', v_billing_entry_id, 'entries_recalculated', v_entry_count);
end;
$$;

revoke all on function public.recalculate_handler_variable_pricing(uuid, text) from public, anon, authenticated;
grant execute on function public.recalculate_handler_variable_pricing(uuid, text) to service_role;
commit;
