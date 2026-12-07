begin;

alter table public.trial_seminars
  add column if not exists handler_capacity integer null check (handler_capacity is null or handler_capacity > 0),
  add column if not exists audit_capacity integer null check (audit_capacity is null or audit_capacity > 0),
  add column if not exists handler_fee numeric(10,2) not null default 0 check (handler_fee >= 0),
  add column if not exists audit_fee numeric(10,2) not null default 0 check (audit_fee >= 0),
  add column if not exists allow_guest_handlers boolean not null default true,
  add column if not exists allow_guest_auditors boolean not null default true;

alter table public.trial_seminar_registrations
  add column if not exists seat_type text not null default 'handler' check (seat_type in ('handler','audit')),
  add column if not exists attendee_type text not null default 'cwags' check (attendee_type in ('cwags','guest')),
  add column if not exists dog_name text null,
  add column if not exists organization_name text null,
  add column if not exists emergency_contact text null;

create index if not exists trial_seminar_registration_seat_idx
  on public.trial_seminar_registrations (seminar_id, seat_type, status);

commit;
