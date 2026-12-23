begin;

create table if not exists public.trial_seminar_priority_holds (
  id uuid primary key default gen_random_uuid(),
  trial_id uuid not null references public.trials(id) on delete cascade,
  trial_round_id uuid not null references public.trial_rounds(id) on delete cascade,
  reserved_slots integer not null check (reserved_slots >= 0),
  released_at timestamptz null,
  released_by uuid null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (trial_round_id)
);

alter table public.entry_selections
  add column if not exists seminar_priority_claimed boolean not null default false;

alter table public.trial_seminar_priority_holds enable row level security;
revoke all on public.trial_seminar_priority_holds from anon, authenticated;

-- Locks the hold row, validates the registered Handler OR Audit seminar seat,
-- and never trusts a browser supplied handler identity.
create or replace function public.claim_seminar_priority_hold(
  p_trial_id uuid, p_trial_round_id uuid, p_entry_id uuid
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare h public.trial_seminar_priority_holds%rowtype; e public.entries%rowtype;
  handler_key text; registered boolean:=false; used_count integer:=0;
begin
  select * into h from public.trial_seminar_priority_holds
    where trial_id=p_trial_id and trial_round_id=p_trial_round_id for update;
  if not found or h.released_at is not null then return jsonb_build_object('eligible',false,'reason','NO_ACTIVE_HOLD'); end if;
  select * into e from public.entries where id=p_entry_id and trial_id=p_trial_id for update;
  if not found then raise exception 'ENTRY_NOT_FOUND'; end if;
  handler_key:=case when e.cwags_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{2}$' then left(e.cwags_number,7) else lower(coalesce(e.handler_email,'')) end;
  select exists(select 1 from public.trial_seminar_registrations r join public.trial_seminars s on s.id=r.seminar_id where s.trial_id=p_trial_id and r.handler_key=handler_key and r.status='registered' and r.seat_type in ('handler','audit')) into registered;
  if not registered then return jsonb_build_object('eligible',false,'reason','SEMINAR_HANDLER_NOT_REGISTERED'); end if;
  select count(*) into used_count from public.entry_selections where trial_round_id=p_trial_round_id and seminar_priority_claimed and lower(coalesce(entry_status,'entered')) not in ('waitlisted','withdrawn','cancelled','deleted');
  if used_count>=h.reserved_slots then return jsonb_build_object('eligible',false,'reason','PRIORITY_HOLD_FULL'); end if;
  return jsonb_build_object('eligible',true,'reason','PRIORITY_HOLD_AVAILABLE','reserved_slots',h.reserved_slots,'used_slots',used_count);
end; $$;

revoke all on function public.claim_seminar_priority_hold(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.claim_seminar_priority_hold(uuid,uuid,uuid) to service_role;

commit;
