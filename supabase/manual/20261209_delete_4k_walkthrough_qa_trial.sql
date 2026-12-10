-- Permanently remove ONLY the disposable 4K secretary-walkthrough QA trial.
-- Run the complete script in the Supabase SQL Editor as postgres.
-- It is transactional: any failure rolls back every change.
-- Do not change the UUID or expected name unless you intend to target a different trial.

begin;

do $$
declare
  v_trial_id constant uuid := '4a3eda1d-8ef7-4c86-a06c-b013b0182f87'::uuid;
  v_expected_name constant text := 'ZZZ 4K Secretary Walkthrough QA — Delete After Recording';
  v_name text;
  v_entries integer;
  v_selections integer;
  v_scores integer;
  v_payments integer;
  v_journal integer;
  v_deals integer;
  v_seminars integer;
  v_seminar_registrations integer;
begin
  select trial_name into v_name from public.trials where id = v_trial_id for update;
  if not found then
    raise exception 'SAFETY STOP: QA trial % was not found.', v_trial_id;
  end if;
  if v_name is distinct from v_expected_name then
    raise exception 'SAFETY STOP: expected trial name "%", found "%".', v_expected_name, v_name;
  end if;

  select count(*) into v_entries from public.entries where trial_id = v_trial_id;
  select count(*) into v_selections from public.entry_selections es join public.entries e on e.id = es.entry_id where e.trial_id = v_trial_id;
  select count(*) into v_scores from public.scores s join public.entry_selections es on es.id = s.entry_selection_id join public.entries e on e.id = es.entry_id where e.trial_id = v_trial_id;
  select count(*) into v_payments from public.entry_payment_transactions p join public.entries e on e.id = p.entry_id where e.trial_id = v_trial_id;
  select count(*) into v_journal from public.trial_activity_log where trial_id = v_trial_id;
  select count(*) into v_deals from public.trial_pricing_deals where trial_id = v_trial_id;
  select count(*) into v_seminars from public.trial_seminars where trial_id = v_trial_id;
  select count(*) into v_seminar_registrations from public.trial_seminar_registrations where trial_id = v_trial_id;

  raise notice 'Deleting QA trial "%": % entries, % selections, % scores, % payments, % journal records, % pricing deals, % seminars, % seminar registrations.',
    v_name, v_entries, v_selections, v_scores, v_payments, v_journal, v_deals, v_seminars, v_seminar_registrations;
end $$;

-- Delete audit/financial/score children first. Journal snapshots can retain entry data.
delete from public.trial_activity_log where trial_id = '4a3eda1d-8ef7-4c86-a06c-b013b0182f87'::uuid;
delete from public.entry_payment_transactions p using public.entries e where p.entry_id = e.id and e.trial_id = '4a3eda1d-8ef7-4c86-a06c-b013b0182f87'::uuid;
delete from public.scores s using public.entry_selections es, public.entries e where s.entry_selection_id = es.id and es.entry_id = e.id and e.trial_id = '4a3eda1d-8ef7-4c86-a06c-b013b0182f87'::uuid;

-- Selection triggers recalculate parents and journal changes. Disable them only
-- inside this transaction while their parent trial is being removed.
alter table public.entry_selections disable trigger user;
delete from public.entry_selections es using public.entries e where es.entry_id = e.id and e.trial_id = '4a3eda1d-8ef7-4c86-a06c-b013b0182f87'::uuid;
alter table public.entry_selections enable trigger user;
delete from public.entries where trial_id = '4a3eda1d-8ef7-4c86-a06c-b013b0182f87'::uuid;

-- Trial-owned setup (days, classes, rounds, pricing, seminar, plans and links)
-- is removed through its existing trial-level cascade relationships.
delete from public.trials
where id = '4a3eda1d-8ef7-4c86-a06c-b013b0182f87'::uuid
  and trial_name = 'ZZZ 4K Secretary Walkthrough QA — Delete After Recording';

do $$
begin
  if exists (select 1 from public.trials where id = '4a3eda1d-8ef7-4c86-a06c-b013b0182f87'::uuid)
     or exists (select 1 from public.entries where trial_id = '4a3eda1d-8ef7-4c86-a06c-b013b0182f87'::uuid)
     or exists (select 1 from public.trial_seminar_registrations where trial_id = '4a3eda1d-8ef7-4c86-a06c-b013b0182f87'::uuid) then
    raise exception 'DELETE FAILED: QA trial data remains; rolling back entire transaction.';
  end if;
end $$;

commit;

select jsonb_build_object(
  'status', '4K WALKTHROUGH QA TRIAL PERMANENTLY DELETED',
  'trial_id', '4a3eda1d-8ef7-4c86-a06c-b013b0182f87',
  'trial_exists', exists (select 1 from public.trials where id = '4a3eda1d-8ef7-4c86-a06c-b013b0182f87'::uuid),
  'remaining_entries', (select count(*) from public.entries where trial_id = '4a3eda1d-8ef7-4c86-a06c-b013b0182f87'::uuid),
  'remaining_seminar_registrations', (select count(*) from public.trial_seminar_registrations where trial_id = '4a3eda1d-8ef7-4c86-a06c-b013b0182f87'::uuid)
) as result;
