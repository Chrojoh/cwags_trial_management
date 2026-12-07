begin;

-- A private, revocable link lets an assigned Obedience judge arrange only the
-- rounds they judge. The opaque token itself is never stored in this table.
create table if not exists public.judge_obedience_plan_links (
  id uuid primary key default gen_random_uuid(),
  trial_id uuid not null references public.trials(id) on delete cascade,
  judge_name text not null,
  normalized_judge_name text not null,
  token_hash text not null unique,
  status text not null default 'active' check (status in ('active', 'revoked', 'expired')),
  expires_at timestamptz not null,
  created_by uuid not null references public.users(id),
  created_at timestamptz not null default now(),
  revoked_at timestamptz null,
  last_accessed_at timestamptz null
);

create index if not exists judge_obedience_plan_links_lookup_idx
  on public.judge_obedience_plan_links (token_hash)
  where status = 'active';

create unique index if not exists judge_obedience_plan_links_one_active_judge_idx
  on public.judge_obedience_plan_links (trial_id, normalized_judge_name)
  where status = 'active';

alter table public.judge_obedience_plan_links enable row level security;
revoke all on table public.judge_obedience_plan_links from anon, authenticated;

-- The public judge link has no Supabase table access. Server routes validate
-- its token and use the service-role server client to read/write narrowly.
alter table public.obedience_class_plan_revisions
  add column if not exists judge_link_id uuid null
    references public.judge_obedience_plan_links(id) on delete set null;

alter table public.obedience_class_plan_revisions
  alter column created_by drop not null;

create index if not exists obedience_plan_judge_link_idx
  on public.obedience_class_plan_revisions (judge_link_id, created_at desc)
  where judge_link_id is not null;

comment on table public.judge_obedience_plan_links is
  'Private, revocable judge-scoped links for preparing Obedience class plans. Tokens are stored only as SHA-256 hashes.';

commit;
