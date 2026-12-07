begin;
create table if not exists public.trial_pricing_deals (
 id uuid primary key default gen_random_uuid(), trial_id uuid not null references public.trials(id) on delete cascade,
 name text not null, is_enabled boolean not null default true, applies_to text not null check(applies_to in('handler','dog')),
 reward_type text not null check(reward_type in('amount','percent')), reward_value numeric(10,2) not null check(reward_value>=0),
 qualification_type text not null check(qualification_type in('regular_runs','class_runs','day_runs','trial_runs','league_runs','early_entry','seminar')),
 required_count integer null, class_ids uuid[] null, day_numbers integer[] null, deadline_at timestamptz null,
 count_feo boolean not null default false, allow_stacking boolean not null default false, priority integer not null default 0,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now());
alter table public.trial_pricing_deals enable row level security;
revoke all on public.trial_pricing_deals from anon,authenticated;
create index if not exists trial_pricing_deals_trial_idx on public.trial_pricing_deals(trial_id,is_enabled,priority);
commit;
