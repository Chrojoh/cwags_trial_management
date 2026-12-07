begin;
create or replace function public.register_trial_seminar_guest(p_trial_id uuid,p_name text,p_email text,p_phone text,p_emergency text,p_seat_type text,p_dog_name text,p_organization text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare s public.trial_seminars%rowtype; used_count integer; cap integer; fee numeric; status_value text;
begin
 select * into s from public.trial_seminars where trial_id=p_trial_id and is_enabled and is_open; if not found then raise exception 'SEMINAR_NOT_OPEN'; end if;
 if p_seat_type not in ('handler','audit') then raise exception 'INVALID_SEAT_TYPE'; end if;
 if p_seat_type='handler' and not s.allow_guest_handlers then raise exception 'GUEST_HANDLER_NOT_ALLOWED'; end if;
 if p_seat_type='audit' and not s.allow_guest_auditors then raise exception 'GUEST_AUDITOR_NOT_ALLOWED'; end if;
 cap:=case when p_seat_type='handler' then s.handler_capacity else s.audit_capacity end; fee:=case when p_seat_type='handler' then s.handler_fee else s.audit_fee end;
 select count(*) into used_count from public.trial_seminar_registrations where seminar_id=s.id and seat_type=p_seat_type and status='registered';
 status_value:=case when cap is not null and used_count>=cap then 'waitlisted' else 'registered' end;
 insert into public.trial_seminar_registrations(seminar_id,trial_id,handler_key,handler_name,handler_email,handler_phone,emergency_contact,seat_type,attendee_type,dog_name,organization_name,status,seminar_fee)
 values(s.id,p_trial_id,lower(trim(p_email)),p_name,lower(trim(p_email)),nullif(trim(p_phone),''),nullif(trim(p_emergency),''),p_seat_type,'guest',nullif(trim(p_dog_name),''),nullif(trim(p_organization),''),status_value,fee)
 on conflict(seminar_id,handler_key) do update set handler_name=excluded.handler_name,handler_phone=excluded.handler_phone,emergency_contact=excluded.emergency_contact,seat_type=excluded.seat_type,attendee_type='guest',dog_name=excluded.dog_name,organization_name=excluded.organization_name,status=excluded.status,seminar_fee=excluded.seminar_fee,updated_at=now();
 return jsonb_build_object('status',status_value,'seat_type',p_seat_type,'fee',fee);
end; $$;
revoke all on function public.register_trial_seminar_guest(uuid,text,text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.register_trial_seminar_guest(uuid,text,text,text,text,text,text,text) to service_role;
commit;
