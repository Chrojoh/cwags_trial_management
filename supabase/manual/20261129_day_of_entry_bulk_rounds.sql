-- Server-only, all-or-nothing day-of entry for selected rounds of one class/day.
create or replace function public.add_day_of_entry_rounds_atomic(
  p_trial_id uuid, p_round_ids uuid[], p_cwags_number text, p_handler_name text,
  p_dog_call_name text, p_entry_type text default 'regular', p_jump_height text default null,
  p_games_subclass text default null, p_changed_by uuid default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_round_ids uuid[] := array(select distinct unnest(coalesce(p_round_ids, '{}'::uuid[])));
  v_entry_id uuid; v_found integer; v_classes integer; v_days integer; v_new boolean := false;
  v_round record; v_fee numeric; v_position integer; v_results jsonb := '[]'::jsonb;
  v_user text := 'Administrator'; v_summary jsonb; v_type text := lower(trim(coalesce(p_entry_type,'regular')));
begin
  if not public.uses_forward_entry_summary_model(p_trial_id) then raise exception using message='TRIAL_USES_LEGACY_ENTRY_SUMMARY_MODEL'; end if;
  if coalesce(array_length(v_round_ids,1),0)=0 then raise exception using message='ROUND_REQUIRED'; end if;
  if v_type not in ('regular','feo') then raise exception using message='INVALID_ENTRY_TYPE'; end if;
  if nullif(trim(p_cwags_number),'') is null or nullif(trim(p_handler_name),'') is null or nullif(trim(p_dog_call_name),'') is null then raise exception using message='ENTRY_DETAILS_REQUIRED'; end if;
  perform tr.id from public.trial_rounds tr join public.trial_classes tc on tc.id=tr.trial_class_id join public.trial_days td on td.id=tc.trial_day_id where tr.id=any(v_round_ids) and td.trial_id=p_trial_id for update of tr;
  select count(*),count(distinct tr.trial_class_id),count(distinct tc.trial_day_id) into v_found,v_classes,v_days from public.trial_rounds tr join public.trial_classes tc on tc.id=tr.trial_class_id join public.trial_days td on td.id=tc.trial_day_id where tr.id=any(v_round_ids) and td.trial_id=p_trial_id;
  if v_found<>array_length(v_round_ids,1) then raise exception using message='ROUND_NOT_FOUND'; end if;
  if v_classes<>1 or v_days<>1 then raise exception using message='ROUNDS_MUST_SHARE_CLASS_AND_DAY'; end if;
  select id into v_entry_id from public.entries where trial_id=p_trial_id and upper(trim(cwags_number))=upper(trim(p_cwags_number)) order by created_at,id limit 1 for update;
  if v_entry_id is null then
    insert into public.entries(trial_id,handler_name,dog_call_name,cwags_number,waiver_accepted,total_fee,amount_owed,payment_status,entry_status)
    values(p_trial_id,trim(p_handler_name),trim(p_dog_call_name),upper(trim(p_cwags_number)),true,0,0,'pending','confirmed') returning id into v_entry_id; v_new:=true;
  end if;
  if exists(select 1 from public.entry_selections where entry_id=v_entry_id and trial_round_id=any(v_round_ids) and lower(coalesce(entry_status,''))<>'withdrawn') then raise exception using message='DOG_ALREADY_ENTERED_IN_SELECTED_ROUND'; end if;
  for v_round in select tr.id,tr.round_number,tc.entry_fee,tc.feo_available,tc.feo_price,tc.class_name from public.trial_rounds tr join public.trial_classes tc on tc.id=tr.trial_class_id where tr.id=any(v_round_ids) order by tr.round_number,tr.id loop
    if v_type='feo' and not coalesce(v_round.feo_available,false) then raise exception using message='FEO_NOT_AVAILABLE'; end if;
    v_fee:=case when v_type='feo' then coalesce(v_round.feo_price,round(coalesce(v_round.entry_fee,0)*.5)) else coalesce(v_round.entry_fee,0) end;
    select coalesce(max(running_position),0)+1 into v_position from public.entry_selections where trial_round_id=v_round.id and lower(coalesce(entry_status,'')) not in ('waitlisted','withdrawn');
    insert into public.entry_selections(entry_id,trial_round_id,entry_type,fee,running_position,entry_status,jump_height,games_subclass) values(v_entry_id,v_round.id,v_type,v_fee,v_position,'entered',nullif(trim(p_jump_height),''),nullif(trim(p_games_subclass),''));
    v_results:=v_results||jsonb_build_array(jsonb_build_object('trialRoundId',v_round.id,'roundNumber',v_round.round_number,'className',v_round.class_name,'fee',v_fee,'runningPosition',v_position));
  end loop;
  v_summary:=public.recalculate_parent_entry_summary(v_entry_id);
  if p_changed_by is not null then select coalesce(nullif(trim(concat_ws(' ',first_name,last_name)),''),'Administrator') into v_user from public.users where id=p_changed_by; v_user:=coalesce(v_user,'Administrator'); end if;
  insert into public.trial_activity_log(trial_id,activity_type,entry_id,snapshot_data,user_id,user_name) values(p_trial_id,'live_event_entry_added',v_entry_id,jsonb_build_object('handler_name',trim(p_handler_name),'dog_call_name',trim(p_dog_call_name),'cwags_number',upper(trim(p_cwags_number)),'rounds',v_results,'created_new_entry',v_new,'source','live_event_day_of','financial_status',v_summary),p_changed_by,v_user);
  return jsonb_build_object('entryId',v_entry_id,'createdEntry',v_new,'rounds',v_results,'financialStatus',v_summary);
end; $$;
revoke all on function public.add_day_of_entry_rounds_atomic(uuid,uuid[],text,text,text,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.add_day_of_entry_rounds_atomic(uuid,uuid[],text,text,text,text,text,text,uuid) to service_role;
notify pgrst,'reload schema';
