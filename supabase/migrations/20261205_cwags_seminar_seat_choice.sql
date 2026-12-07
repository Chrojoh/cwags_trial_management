begin;
create or replace function public.set_cwags_seminar_seat(p_trial_id uuid,p_handler_key text,p_seat_type text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare s public.trial_seminars%rowtype; used_count integer; cap integer; price numeric; state text;
begin
 select * into s from public.trial_seminars where trial_id=p_trial_id and is_enabled and is_open; if not found then raise exception 'SEMINAR_NOT_OPEN'; end if;
 if p_seat_type not in ('handler','audit') then raise exception 'INVALID_SEAT_TYPE'; end if;
 cap:=case when p_seat_type='handler' then s.handler_capacity else s.audit_capacity end; price:=case when p_seat_type='handler' then s.handler_fee else s.audit_fee end;
 select count(*) into used_count from public.trial_seminar_registrations where seminar_id=s.id and seat_type=p_seat_type and status='registered' and handler_key<>p_handler_key;
 state:=case when cap is not null and used_count>=cap then 'waitlisted' else 'registered' end;
 update public.trial_seminar_registrations set seat_type=p_seat_type,attendee_type='cwags',status=state,seminar_fee=case when state='registered' then price else 0 end,updated_at=now() where seminar_id=s.id and handler_key=p_handler_key;
 return jsonb_build_object('status',state,'seat_type',p_seat_type,'fee',case when state='registered' then price else 0 end);
end; $$;
revoke all on function public.set_cwags_seminar_seat(uuid,text,text) from public,anon,authenticated;
grant execute on function public.set_cwags_seminar_seat(uuid,text,text) to service_role;
commit;
