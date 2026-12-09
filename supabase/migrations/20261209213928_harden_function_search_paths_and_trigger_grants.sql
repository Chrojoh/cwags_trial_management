begin;

-- These internal functions are only invoked by server-side code or triggers.
-- Pinning their search path prevents a caller from influencing unqualified
-- object resolution through a role-specific search_path.
alter function public.get_next_waitlist_position(uuid) set search_path = public, pg_temp;
alter function public.delete_trial_by_id(uuid) set search_path = public, pg_temp;
alter function public.get_qualified_judges(character varying, character varying) set search_path = public, pg_temp;
alter function public.set_class_type() set search_path = public, pg_temp;
alter function public.update_updated_at_column() set search_path = public, pg_temp;

-- This is a trigger function, not an API. Direct execution by browser roles
-- is unnecessary and makes the security-definer function an avoidable RPC
-- surface. The trigger keeps working after EXECUTE is revoked.
revoke all on function public.prevent_assistant_financial_entry_changes() from public, anon, authenticated;
grant execute on function public.prevent_assistant_financial_entry_changes() to service_role;

commit;
