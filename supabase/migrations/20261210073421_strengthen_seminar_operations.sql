begin;

-- Content and policy fields make a seminar usable without an accompanying
-- premium. Payment status is deliberately a tracking field, not a payment
-- processor or a substitute for the trial's financial ledger.
alter table public.trial_seminars
  add column if not exists payment_instructions text null,
  add column if not exists cancellation_policy text null,
  add column if not exists refund_policy text null;

alter table public.trial_seminar_registrations
  add column if not exists payment_status text not null default 'unpaid'
    check (payment_status in ('unpaid', 'paid', 'refunded', 'waived')),
  add column if not exists payment_note text null,
  add column if not exists admin_note text null,
  add column if not exists cancelled_at timestamptz null;

-- A single seminar row lock serializes registrations, changes of seat and
-- waitlist promotions. This prevents two simultaneous requests from taking
-- the final available handler or audit space.
create or replace function public.register_trial_seminar_guest(
  p_trial_id uuid, p_name text, p_email text, p_phone text, p_emergency text,
  p_seat_type text, p_dog_name text, p_organization text
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare s public.trial_seminars%rowtype; used_count integer; cap integer; fee numeric; status_value text;
begin
  select * into s from public.trial_seminars
    where trial_id=p_trial_id and is_enabled and is_open for update;
  if not found then raise exception 'SEMINAR_NOT_OPEN'; end if;
  if p_seat_type not in ('handler','audit') then raise exception 'INVALID_SEAT_TYPE'; end if;
  if p_seat_type='handler' and not s.allow_guest_handlers then raise exception 'GUEST_HANDLER_NOT_ALLOWED'; end if;
  if p_seat_type='audit' and not s.allow_guest_auditors then raise exception 'GUEST_AUDITOR_NOT_ALLOWED'; end if;
  cap:=case when p_seat_type='handler' then s.handler_capacity else s.audit_capacity end;
  fee:=case when p_seat_type='handler' then s.handler_fee else s.audit_fee end;
  select count(*) into used_count from public.trial_seminar_registrations
    where seminar_id=s.id and seat_type=p_seat_type and status='registered'
      and handler_key<>lower(trim(p_email));
  status_value:=case when cap is not null and used_count>=cap then 'waitlisted' else 'registered' end;
  insert into public.trial_seminar_registrations(
    seminar_id,trial_id,handler_key,handler_name,handler_email,handler_phone,
    emergency_contact,seat_type,attendee_type,dog_name,organization_name,status,seminar_fee
  ) values(
    s.id,p_trial_id,lower(trim(p_email)),p_name,lower(trim(p_email)),nullif(trim(p_phone),''),
    nullif(trim(p_emergency),''),p_seat_type,'guest',nullif(trim(p_dog_name),''),
    nullif(trim(p_organization),''),status_value,case when status_value='registered' then fee else 0 end
  ) on conflict(seminar_id,handler_key) do update set
    handler_name=excluded.handler_name, handler_phone=excluded.handler_phone,
    emergency_contact=excluded.emergency_contact, seat_type=excluded.seat_type,
    attendee_type='guest', dog_name=excluded.dog_name, organization_name=excluded.organization_name,
    status=excluded.status, seminar_fee=excluded.seminar_fee,
    cancelled_at=null, updated_at=now();
  return jsonb_build_object('status',status_value,'seat_type',p_seat_type,'fee',case when status_value='registered' then fee else 0 end);
end; $$;

-- The C-WAGS checkout path receives the same per-seminar lock.
create or replace function public.set_cwags_seminar_seat(p_trial_id uuid,p_handler_key text,p_seat_type text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare s public.trial_seminars%rowtype; r public.trial_seminar_registrations%rowtype; used_count integer; cap integer; price numeric; state text; discount_value numeric;
begin
  select * into s from public.trial_seminars where trial_id=p_trial_id and is_enabled and is_open for update;
  if not found then raise exception 'SEMINAR_NOT_OPEN'; end if;
  if p_seat_type not in ('handler','audit') then raise exception 'INVALID_SEAT_TYPE'; end if;
  cap:=case when p_seat_type='handler' then s.handler_capacity else s.audit_capacity end;
  price:=case when p_seat_type='handler' then s.handler_fee else s.audit_fee end;
  select count(*) into used_count from public.trial_seminar_registrations where seminar_id=s.id and seat_type=p_seat_type and status='registered' and handler_key<>p_handler_key;
  state:=case when cap is not null and used_count>=cap then 'waitlisted' else 'registered' end;
  select * into r from public.trial_seminar_registrations where seminar_id=s.id and handler_key=p_handler_key for update;
  if not found then raise exception 'SEMINAR_REGISTRATION_NOT_FOUND'; end if;
  discount_value:=case when p_seat_type='handler' and state='registered' then r.applied_trial_discount else 0 end;
  update public.trial_seminar_registrations set seat_type=p_seat_type,attendee_type='cwags',status=state,seminar_fee=case when state='registered' then price else 0 end,applied_trial_discount=discount_value,updated_at=now() where id=r.id;
  update public.entries set seminar_fee=case when state='registered' then price else 0 end,seminar_discount=discount_value where id=r.billing_entry_id;
  return jsonb_build_object('status',state,'seat_type',p_seat_type,'fee',case when state='registered' then price else 0 end);
end; $$;

revoke all on function public.set_cwags_seminar_seat(uuid,text,text) from public,anon,authenticated;
grant execute on function public.set_cwags_seminar_seat(uuid,text,text) to service_role;

-- Server-only administration of a single attendee. It also uses the seminar
-- row lock, so restoring or moving an attendee cannot overbook a seat type.
create or replace function public.manage_trial_seminar_registration(
  p_registration_id uuid, p_action text, p_seat_type text default null,
  p_payment_status text default null, p_payment_note text default null,
  p_admin_note text default null
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare r public.trial_seminar_registrations%rowtype; s public.trial_seminars%rowtype;
  v_seat text; v_cap integer; v_used integer; v_status text;
begin
  select * into r from public.trial_seminar_registrations where id=p_registration_id for update;
  if not found then raise exception 'SEMINAR_REGISTRATION_NOT_FOUND'; end if;
  select * into s from public.trial_seminars where id=r.seminar_id for update;
  if not found then raise exception 'SEMINAR_NOT_FOUND'; end if;
  if p_action not in ('cancel','restore','change_seat','update') then raise exception 'INVALID_SEMINAR_ACTION'; end if;
  v_seat:=coalesce(nullif(p_seat_type,''),r.seat_type);
  if v_seat not in ('handler','audit') then raise exception 'INVALID_SEAT_TYPE'; end if;
  if p_action='cancel' then
    update public.trial_seminar_registrations set status='cancelled',cancelled_at=now(),updated_at=now(),
      payment_status=coalesce(p_payment_status,payment_status),payment_note=coalesce(p_payment_note,payment_note),admin_note=coalesce(p_admin_note,admin_note)
      where id=r.id;
  else
    v_cap:=case when v_seat='handler' then s.handler_capacity else s.audit_capacity end;
    select count(*) into v_used from public.trial_seminar_registrations
      where seminar_id=s.id and seat_type=v_seat and status='registered' and id<>r.id;
    v_status:=case when v_cap is not null and v_used>=v_cap then 'waitlisted' else 'registered' end;
    update public.trial_seminar_registrations set seat_type=v_seat,status=v_status,cancelled_at=null,
      seminar_fee=case when v_status='registered' then case when v_seat='handler' then s.handler_fee else s.audit_fee end else 0 end,
      payment_status=coalesce(p_payment_status,payment_status),payment_note=coalesce(p_payment_note,payment_note),admin_note=coalesce(p_admin_note,admin_note),updated_at=now()
      where id=r.id;
  end if;
  return (select jsonb_build_object('id',id,'status',status,'seat_type',seat_type,'payment_status',payment_status,'seminar_fee',seminar_fee) from public.trial_seminar_registrations where id=r.id);
end; $$;

revoke all on function public.register_trial_seminar_guest(uuid,text,text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.register_trial_seminar_guest(uuid,text,text,text,text,text,text,text) to service_role;
revoke all on function public.manage_trial_seminar_registration(uuid,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.manage_trial_seminar_registration(uuid,text,text,text,text,text) to service_role;

commit;
