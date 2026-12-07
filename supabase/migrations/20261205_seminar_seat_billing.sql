begin;
create or replace function public.set_cwags_seminar_seat(p_trial_id uuid,p_handler_key text,p_seat_type text) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare s public.trial_seminars%rowtype; r public.trial_seminar_registrations%rowtype; used_count integer; cap integer; price numeric; state text; discount_value numeric;
begin
 select * into s from public.trial_seminars where trial_id=p_trial_id and is_enabled and is_open; if not found then raise exception 'SEMINAR_NOT_OPEN'; end if;
 cap:=case when p_seat_type='handler' then s.handler_capacity else s.audit_capacity end; price:=case when p_seat_type='handler' then s.handler_fee else s.audit_fee end; select count(*) into used_count from public.trial_seminar_registrations where seminar_id=s.id and seat_type=p_seat_type and status='registered' and handler_key<>p_handler_key; state:=case when cap is not null and used_count>=cap then 'waitlisted' else 'registered' end;
 select * into r from public.trial_seminar_registrations where seminar_id=s.id and handler_key=p_handler_key for update; if not found then raise exception 'SEMINAR_REGISTRATION_NOT_FOUND'; end if; discount_value:=case when p_seat_type='handler' and state='registered' then r.applied_trial_discount else 0 end;
 update public.trial_seminar_registrations set seat_type=p_seat_type,attendee_type='cwags',status=state,seminar_fee=case when state='registered' then price else 0 end,applied_trial_discount=discount_value,updated_at=now() where id=r.id;
 update public.entries set seminar_fee=case when state='registered' then price else 0 end,seminar_discount=discount_value where id=r.billing_entry_id;
 return jsonb_build_object('status',state,'seat_type',p_seat_type,'fee',case when state='registered' then price else 0 end,'trial_discount',discount_value);
end; $$;
commit;
