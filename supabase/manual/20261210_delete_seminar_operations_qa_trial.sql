-- Permanently remove ONLY the disposable seminar QA trial created on 2026-12-10.
-- Run the whole script in the Supabase SQL Editor as postgres. It is one
-- transaction: a safety check or delete error rolls back every operation.
--
-- Do not change the ID or expected name unless you intend to delete another trial.

begin;

create temporary table cleanup_trial (
  trial_id uuid primary key,
  expected_name text not null
) on commit drop;

insert into cleanup_trial (trial_id, expected_name) values
  ('c63c68c3-2590-4c50-91e6-c6efa13d64f8'::uuid, 'ZZZ Seminar Operations QA — Delete After Test');

do $$
declare v_found_name text;
begin
  select t.trial_name into v_found_name
  from public.trials t join cleanup_trial c on c.trial_id = t.id
  for update;

  if v_found_name is null then
    raise exception 'SAFETY STOP: the QA trial was not found.';
  end if;
  if v_found_name <> (select expected_name from cleanup_trial) then
    raise exception 'SAFETY STOP: expected "%" but found "%".',
      (select expected_name from cleanup_trial), v_found_name;
  end if;
end $$;

-- Review the exact records before the deletions if desired.
select t.id, t.trial_name,
  (select count(*) from public.entries e where e.trial_id = t.id) as entries,
  (select count(*) from public.trial_seminars s where s.trial_id = t.id) as seminars,
  (select count(*) from public.trial_seminar_registrations r where r.trial_id = t.id) as seminar_registrations
from public.trials t join cleanup_trial c on c.trial_id = t.id;

delete from public.trial_activity_log l using cleanup_trial c where l.trial_id = c.trial_id;
delete from public.entry_payment_transactions p using public.entries e, cleanup_trial c
where p.entry_id = e.id and e.trial_id = c.trial_id;
delete from public.scores s using public.entry_selections es, public.entries e, cleanup_trial c
where s.entry_selection_id = es.id and es.entry_id = e.id and e.trial_id = c.trial_id;

alter table public.entry_selections disable trigger user;
delete from public.entry_selections es using public.entries e, cleanup_trial c
where es.entry_id = e.id and e.trial_id = c.trial_id;
alter table public.entry_selections enable trigger user;

delete from public.entries e using cleanup_trial c where e.trial_id = c.trial_id;

-- The remaining trial-owned setup (including seminar records, pricing deals,
-- days, classes, rounds, premium data, collaborators, and Ringside) cascades.
delete from public.trials t using cleanup_trial c
where t.id = c.trial_id and t.trial_name = c.expected_name;

do $$
begin
  if exists (select 1 from public.trials t join cleanup_trial c on c.trial_id = t.id) then
    raise exception 'DELETE FAILED: the QA trial remains.';
  end if;
end $$;

commit;

select 'QA seminar operations trial permanently deleted' as result;
