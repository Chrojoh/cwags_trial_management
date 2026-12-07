begin;

create table if not exists public.trial_seminars (
  id uuid primary key default gen_random_uuid(),
  trial_id uuid not null unique references public.trials(id) on delete cascade,
  is_enabled boolean not null default false,
  is_open boolean not null default true,
  title text not null default 'Trial Seminar',
  description text null,
  instructor_name text null,
  location text null,
  starts_at timestamptz null,
  ends_at timestamptz null,
  capacity integer null check (capacity is null or capacity > 0),
  seminar_fee numeric(10,2) not null default 0 check (seminar_fee >= 0),
  required_regular_runs integer not null default 1 check (required_regular_runs > 0),
  trial_discount numeric(10,2) not null default 0 check (trial_discount >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.trial_seminar_registrations (
  id uuid primary key default gen_random_uuid(),
  seminar_id uuid not null references public.trial_seminars(id) on delete cascade,
  trial_id uuid not null references public.trials(id) on delete cascade,
  handler_key text not null,
  handler_name text not null,
  handler_email text not null,
  handler_phone text null,
  status text not null check (status in ('registered', 'waitlisted', 'cancelled')),
  seminar_fee numeric(10,2) not null default 0,
  applied_trial_discount numeric(10,2) not null default 0,
  billing_entry_id uuid null references public.entries(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (seminar_id, handler_key)
);

create index if not exists trial_seminar_registration_handler_idx
  on public.trial_seminar_registrations (trial_id, handler_key);

alter table public.entries add column if not exists seminar_fee numeric(10,2) not null default 0;
alter table public.entries add column if not exists seminar_discount numeric(10,2) not null default 0;

alter table public.trial_seminars enable row level security;
alter table public.trial_seminar_registrations enable row level security;
revoke all on public.trial_seminars, public.trial_seminar_registrations from anon, authenticated;

create or replace function public.reconcile_trial_seminar_registration(
  p_trial_id uuid,
  p_cwags_number text,
  p_handler_name text,
  p_handler_email text,
  p_handler_phone text,
  p_wants_seminar boolean
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_seminar public.trial_seminars%rowtype;
  v_handler_key text;
  v_billing_entry_id uuid;
  v_regular_runs integer := 0;
  v_registered integer := 0;
  v_status text := 'cancelled';
  v_discount numeric := 0;
  v_fee numeric := 0;
begin
  select * into v_seminar from public.trial_seminars where trial_id = p_trial_id and is_enabled = true;
  if not found then return jsonb_build_object('enabled', false); end if;
  v_handler_key := case when p_cwags_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{2}$'
    then substring(p_cwags_number from 1 for 7)
    else lower(trim(p_handler_email)) end;
  if v_handler_key = '' then raise exception 'SEMINAR_HANDLER_REQUIRED'; end if;

  select id into v_billing_entry_id from public.entries
   where trial_id = p_trial_id
     and (case when cwags_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{2}$' then substring(cwags_number from 1 for 7) else lower(trim(coalesce(handler_email, ''))) end) = v_handler_key
   order by submitted_at, id limit 1;
  if v_billing_entry_id is null then raise exception 'SEMINAR_ENTRY_REQUIRED'; end if;

  select count(*) into v_regular_runs from public.entry_selections s join public.entries e on e.id = s.entry_id
   where e.trial_id = p_trial_id
     and (case when e.cwags_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{2}$' then substring(e.cwags_number from 1 for 7) else lower(trim(coalesce(e.handler_email, ''))) end) = v_handler_key
     and s.entry_type = 'regular' and s.entry_status not in ('waitlisted', 'withdrawn');

  if p_wants_seminar and v_seminar.is_open then
    select count(*) into v_registered from public.trial_seminar_registrations where seminar_id = v_seminar.id and status = 'registered' and handler_key <> v_handler_key;
    if v_seminar.capacity is not null and v_registered >= v_seminar.capacity then v_status := 'waitlisted'; else v_status := 'registered'; end if;
  end if;
  if v_status = 'registered' then
    v_fee := v_seminar.seminar_fee;
    if v_regular_runs >= v_seminar.required_regular_runs then v_discount := v_seminar.trial_discount; end if;
  end if;

  insert into public.trial_seminar_registrations (seminar_id, trial_id, handler_key, handler_name, handler_email, handler_phone, status, seminar_fee, applied_trial_discount, billing_entry_id)
  values (v_seminar.id, p_trial_id, v_handler_key, p_handler_name, lower(trim(p_handler_email)), nullif(trim(p_handler_phone), ''), v_status, v_fee, v_discount, v_billing_entry_id)
  on conflict (seminar_id, handler_key) do update set handler_name = excluded.handler_name, handler_email = excluded.handler_email, handler_phone = excluded.handler_phone, status = excluded.status, seminar_fee = excluded.seminar_fee, applied_trial_discount = excluded.applied_trial_discount, billing_entry_id = excluded.billing_entry_id, updated_at = now();

  update public.entries set seminar_fee = 0, seminar_discount = 0
   where trial_id = p_trial_id and (case when cwags_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{2}$' then substring(cwags_number from 1 for 7) else lower(trim(coalesce(handler_email, ''))) end) = v_handler_key;
  update public.entries set seminar_fee = v_fee, seminar_discount = v_discount where id = v_billing_entry_id;
  update public.entries e set total_fee = coalesce((select sum(s.fee) from public.entry_selections s where s.entry_id = e.id and s.entry_status not in ('waitlisted', 'withdrawn')), 0) + e.seminar_fee - e.seminar_discount,
    amount_owed = case when e.fees_waived then e.amount_paid else coalesce((select sum(s.fee) from public.entry_selections s where s.entry_id = e.id and s.entry_status not in ('waitlisted', 'withdrawn')), 0) + e.seminar_fee - e.seminar_discount end
   where e.trial_id = p_trial_id and (case when e.cwags_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{2}$' then substring(e.cwags_number from 1 for 7) else lower(trim(coalesce(e.handler_email, ''))) end) = v_handler_key;

  return jsonb_build_object('enabled', true, 'status', v_status, 'regular_runs', v_regular_runs, 'seminar_fee', v_fee, 'trial_discount', v_discount, 'billing_entry_id', v_billing_entry_id);
end; $$;

revoke all on function public.reconcile_trial_seminar_registration(uuid, text, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.reconcile_trial_seminar_registration(uuid, text, text, text, text, boolean) to service_role;

commit;
