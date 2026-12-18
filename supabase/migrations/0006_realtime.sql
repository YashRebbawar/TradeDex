-- Phase 6: live updates on Today.
-- The browser listens for changes to these tables through Supabase Realtime and reloads the page's data.
-- Realtime applies each table's row-level security, so a session only hears about its own rows.
do $$
declare t text;
begin
  foreach t in array array['trades', 'orders', 'alerts', 'worker_state'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
