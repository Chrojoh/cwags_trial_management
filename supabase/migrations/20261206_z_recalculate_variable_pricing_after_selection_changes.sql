-- Keep optional seminar/package and variable-pricing totals correct whenever a
-- selection changes.  This covers public edits, secretary changes, live-event
-- day-of additions, and dropped rounds through the same database path.
--
-- No payment is created or changed here.  If a paid handler becomes overpaid
-- after a dropped round, Financial Summary shows the credit for a secretary to
-- review and record as a separate refund transaction.

begin;

create or replace function public.recalculate_parent_entry_summary(p_entry_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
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
  select
    trial_id,
    entry_status,
    coalesce(amount_paid, 0),
    coalesce(fees_waived, false),
    case
      when cwags_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{2}$' then left(cwags_number, 7)
      else lower(coalesce(handler_email, ''))
    end
  into v_trial_id, v_current_status, v_amount_paid, v_fees_waived, v_handler_key
  from public.entries
  where id = p_entry_id
  for update;

  if not found then
    raise exception using errcode = 'P0001', message = 'ENTRY_NOT_FOUND';
  end if;

  if not public.uses_forward_entry_summary_model(v_trial_id) then
    return jsonb_build_object(
      'entryId', p_entry_id,
      'entryStatus', v_current_status,
      'excluded', true,
      'reason', 'TRIAL_USES_LEGACY_ENTRY_SUMMARY_MODEL'
    );
  end if;

  select
    count(*),
    count(*) filter (where lower(coalesce(entry_status, '')) <> 'withdrawn'),
    count(*) filter (where lower(coalesce(entry_status, '')) = 'waitlisted'),
    coalesce(sum(fee) filter (
      where lower(coalesce(entry_status, '')) not in ('waitlisted', 'withdrawn')
    ), 0)
  into v_total_count, v_active_count, v_waitlisted_count, v_total_fee
  from public.entry_selections
  where entry_id = p_entry_id;

  v_parent_status := case
    when v_total_count = 0 then v_current_status
    when v_active_count = 0 then 'withdrawn'
    when lower(coalesce(v_current_status, '')) = 'no_show' then v_current_status
    when v_active_count = v_waitlisted_count then
      case when lower(coalesce(v_current_status, '')) in ('submitted', 'confirmed')
        then lower(v_current_status)
        else 'submitted'
      end
    when lower(coalesce(v_current_status, '')) in ('submitted', 'confirmed') then v_current_status
    else 'confirmed'
  end;

  v_amount_owed := case when v_fees_waived then v_amount_paid else v_total_fee end;

  update public.entries
     set entry_status = v_parent_status,
         total_fee = v_total_fee,
         amount_owed = v_amount_owed
   where id = p_entry_id;

  -- The pricing function is optional until the pricing migrations are
  -- installed.  It recalculates the whole handler account and places a
  -- handler-level discount on its billing entry.  Calling it here makes a
  -- dropped selection remove an unearned volume/league discount before any
  -- payment credit is considered.
  if v_handler_key <> ''
     and to_regprocedure('public.recalculate_handler_variable_pricing(uuid,text)') is not null then
    perform public.recalculate_handler_variable_pricing(v_trial_id, v_handler_key);
  end if;

  select jsonb_build_object(
    'entryId', id,
    'entryStatus', entry_status,
    'totalFee', total_fee,
    'amountOwed', amount_owed
  ) into v_result
  from public.entries
  where id = p_entry_id;

  return v_result;
end;
$$;

revoke all on function public.recalculate_parent_entry_summary(uuid) from public, anon, authenticated;
grant execute on function public.recalculate_parent_entry_summary(uuid) to service_role;

commit;

-- Expected: the function remains server-only, and a handler recalculation is
-- available after any entered/waitlisted/withdrawn selection changes.
select
  p.proname,
  has_function_privilege('anon', p.oid, 'EXECUTE') as anon_execute,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_execute,
  has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role_execute
from pg_proc p
where p.oid = 'public.recalculate_parent_entry_summary(uuid)'::regprocedure;
