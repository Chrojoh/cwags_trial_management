-- Restore the server-only Regular <-> FEO operation used by Live Event.
--
-- This is deliberately narrower than the original September migration: it
-- does not alter score triggers or historical entries. It uses the current
-- parent-entry summary routine so total_fee and amount_owed follow the same
-- rules as all other selection updates.

create or replace function public.switch_entry_type_atomic(
  p_trial_id uuid,
  p_selection_id uuid,
  p_entry_type text,
  p_changed_by uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_selection record;
  v_fee numeric;
  v_before text;
  v_summary jsonb;
  v_user_name text := 'Administrator';
begin
  if lower(coalesce(p_entry_type, '')) not in ('regular', 'feo') then
    raise exception using errcode = 'P0001', message = 'INVALID_ENTRY_TYPE';
  end if;

  if not public.uses_forward_entry_summary_model(p_trial_id) then
    raise exception using errcode = 'P0001', message = 'TRIAL_USES_LEGACY_ENTRY_SUMMARY_MODEL';
  end if;

  select
    es.id,
    es.entry_id,
    es.entry_type,
    tc.entry_fee,
    tc.feo_available,
    tc.feo_price,
    e.handler_name,
    e.dog_call_name,
    e.cwags_number
  into v_selection
  from public.entry_selections es
  join public.entries e on e.id = es.entry_id
  join public.trial_rounds tr on tr.id = es.trial_round_id
  join public.trial_classes tc on tc.id = tr.trial_class_id
  where es.id = p_selection_id
    and e.trial_id = p_trial_id
  for update of es;

  if not found then
    raise exception using errcode = 'P0001', message = 'SELECTION_NOT_FOUND';
  end if;

  if lower(p_entry_type) = 'feo' and not coalesce(v_selection.feo_available, false) then
    raise exception using errcode = 'P0001', message = 'FEO_NOT_AVAILABLE';
  end if;

  v_before := lower(coalesce(v_selection.entry_type, 'regular'));
  v_fee := case
    when lower(p_entry_type) = 'feo'
      then coalesce(v_selection.feo_price, round(coalesce(v_selection.entry_fee, 0) * 0.5))
    else coalesce(v_selection.entry_fee, 0)
  end;

  update public.entry_selections
     set entry_type = lower(p_entry_type),
         fee = v_fee
   where id = p_selection_id;

  v_summary := public.recalculate_parent_entry_summary(v_selection.entry_id);

  if p_changed_by is not null then
    select coalesce(nullif(trim(concat_ws(' ', first_name, last_name)), ''), 'Administrator')
      into v_user_name
    from public.users
    where id = p_changed_by;
    v_user_name := coalesce(v_user_name, 'Administrator');
  end if;

  insert into public.trial_activity_log (
    trial_id,
    activity_type,
    entry_id,
    snapshot_data,
    user_id,
    user_name
  ) values (
    p_trial_id,
    'entry_type_changed',
    v_selection.entry_id,
    jsonb_build_object(
      'selection_id', p_selection_id,
      'handler_name', v_selection.handler_name,
      'dog_call_name', v_selection.dog_call_name,
      'cwags_number', v_selection.cwags_number,
      'before', v_before,
      'after', lower(p_entry_type),
      'fee', v_fee,
      'financial_status', v_summary
    ),
    p_changed_by,
    v_user_name
  );

  return jsonb_build_object(
    'selectionId', p_selection_id,
    'entryType', lower(p_entry_type),
    'fee', v_fee,
    'financialStatus', v_summary
  );
end;
$$;

revoke all on function public.switch_entry_type_atomic(uuid, uuid, text, uuid)
  from public, anon, authenticated;
grant execute on function public.switch_entry_type_atomic(uuid, uuid, text, uuid)
  to service_role;

-- Verification-only query: expected service_role_execute = true and all
-- browser roles = false.
select
  p.oid::regprocedure as function_signature,
  p.prosecdef as security_definer,
  p.proconfig as settings,
  has_function_privilege('anon', p.oid, 'EXECUTE') as anon_execute,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_execute,
  has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role_execute
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname = 'switch_entry_type_atomic'
  and pg_get_function_identity_arguments(p.oid) = 'p_trial_id uuid, p_selection_id uuid, p_entry_type text, p_changed_by uuid';
