-- The audit and live-gate functions run only as triggers. Nobody calls them
-- over the API, so take away EXECUTE (Postgres does not check it when a
-- trigger fires). Clears the Supabase advisor's security-definer warnings.

revoke execute on function public.audit_settings() from public, anon, authenticated;
revoke execute on function public.audit_order() from public, anon, authenticated;
revoke execute on function public.enforce_live_gate() from public, anon, authenticated;
