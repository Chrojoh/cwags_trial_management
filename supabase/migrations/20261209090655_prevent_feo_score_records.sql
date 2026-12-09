-- FEO runs appear in running orders and score-sheet printouts, but they must
-- never create a score record or a score-recorded activity event.
-- This database guard protects every client path, including direct upserts.

begin;

create or replace function public.prevent_feo_score_record()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if exists (
    select 1
    from public.entry_selections es
    where es.id = new.entry_selection_id
      and lower(coalesce(es.entry_type, 'regular')) = 'feo'
  ) then
    raise exception using
      errcode = '23514',
      message = 'FEO_SCORE_NOT_ALLOWED',
      detail = 'For Exhibition Only selections do not receive stored scores or results.';
  end if;

  return new;
end;
$$;

drop trigger if exists prevent_feo_score_record_trigger on public.scores;
create trigger prevent_feo_score_record_trigger
before insert or update on public.scores
for each row execute function public.prevent_feo_score_record();

commit;

-- Expected: exactly one enabled trigger using public.prevent_feo_score_record().
select tgname, pg_get_triggerdef(oid) as definition
from pg_trigger
where tgrelid = 'public.scores'::regclass
  and tgname = 'prevent_feo_score_record_trigger'
  and not tgisinternal;
