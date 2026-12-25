-- Other people on the gold and Bitcoin pages, each with their own MT5 DEMO account.
-- Every member has private copies of the signals and their own trades under their own user_id, so the existing
-- "own rows only" policies keep people apart. The owner has no row here: the owner is ALLOWED_EMAIL on the server.

create table public.members (
  user_id        uuid primary key references auth.users on delete cascade,
  email          text not null,
  active         boolean not null default true,
  created_at     timestamptz not null default now(),
  port           integer not null unique check (port between 18820 and 18899),  -- their MT5 bridge, on 127.0.0.1
  mt5_login      text check (mt5_login ~ '^[0-9]{4,12}$'),
  mt5_server     text,
  mt5_secret     text,          -- the password, AES-256-GCM; the key is a file on the server, never in the database
  mt5_saved_at   timestamptz,
  mt5_state      text not null default 'none' check (mt5_state in ('none', 'waiting', 'starting', 'running', 'full', 'failed')),
  mt5_note       text not null default '',
  mt5_checked_at timestamptz
);

alter table public.members enable row level security;
create policy "own membership" on public.members for select to authenticated using ((select auth.uid()) = user_id);
revoke all on public.members from anon, authenticated;
-- Everything but the encrypted password. Only the server writes.
grant select (user_id, email, active, created_at, port, mt5_login, mt5_server, mt5_saved_at, mt5_state, mt5_note, mt5_checked_at)
  on public.members to authenticated;
grant select, insert, update, delete on public.members to service_role;
alter publication supabase_realtime add table public.members;

-- The test email goes out with the owner's Resend key to an address its caller chooses, so only the user the worker
-- runs for (the one with a worker_state row, which no browser can write) may send it.
create or replace function public.watchdog_test() returns text
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  addr text;
  sent record;
begin
  if uid is null then raise exception 'Sign in again.'; end if;
  if not exists (select 1 from public.worker_state where user_id = uid) then raise exception 'Only for the desk''s owner.'; end if;
  if exists (select 1 from public.watchdog_events where user_id = uid and kind = 'test' and opened_at > now() - interval '2 minutes') then
    return 'A test was sent less than 2 minutes ago.';
  end if;
  select notify_email into addr from public.settings where user_id = uid;
  select * into sent from private.send_email(addr, 'Day Trading Desk: watchdog test',
    'This is a test from the Settings page. If you are reading it, the watchdog can reach you even when the Sprite is down.');
  insert into public.watchdog_events (user_id, kind, severity, message, detail, resolved_at, notified_at, notify_error)
  values (uid, 'test', 'warn', 'Test email', jsonb_build_object('request_id', sent.request_id), now(),
          case when sent.request_id is not null then now() end, sent.why);
  return coalesce(sent.why, 'Sent to ' || addr || '. Check your inbox; the result shows here in a minute.');
end;
$$;
