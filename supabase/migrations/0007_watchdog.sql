-- Phase 7: the watchdog. The desk watches itself and tells you when something is wrong.
--
-- Two watchers, so one failure cannot hide another:
--   * the worker checks what it can see (sync errors, positions the desk does not know about,
--     a position still open after flat-by) and records an incident in watchdog_events;
--   * this database checks the worker from outside: a pg_cron job every 5 minutes opens a
--     'worker_silent' incident when the worker has not reported in during market hours
--     (a stopped process or a Sprite left asleep), and emails you through Resend with pg_net.
-- One incident per kind stays open until the problem clears, so you get one message, not one every 5 minutes.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

alter table public.worker_state
  add column if not exists heartbeat_at      timestamptz,
  add column if not exists last_backup       date,
  add column if not exists last_backup_bytes bigint;

-- Trading sessions from Alpaca's calendar, written by the worker. Market-wide, not per user.
create table if not exists public.market_sessions (
  date     date primary key,
  open_at  timestamptz not null,
  close_at timestamptz not null
);
alter table public.market_sessions enable row level security;
create policy read_all on public.market_sessions for select to authenticated using (true);

create table if not exists public.watchdog_events (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users on delete cascade,
  kind         text not null check (kind in ('worker_silent', 'sync_failing', 'position_mismatch', 'open_after_flat_by', 'test')),
  severity     text not null check (severity in ('warn', 'critical')),
  message      text not null,
  detail       jsonb,
  opened_at    timestamptz not null default now(),
  resolved_at  timestamptz,
  notified_at  timestamptz,
  notify_error text
);
create unique index if not exists watchdog_one_open on public.watchdog_events (user_id, kind) where resolved_at is null;
create index if not exists watchdog_recent on public.watchdog_events (user_id, opened_at desc);
alter table public.watchdog_events enable row level security;
create policy read_own on public.watchdog_events for select to authenticated using (user_id = (select auth.uid()));

-- The page reloads when an incident opens or closes.
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'watchdog_events') then
    alter publication supabase_realtime add table public.watchdog_events;
  end if;
end $$;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- Is the US market in session now? Uses Alpaca's calendar for the dates it covers, else weekdays 09:30-16:00 New York.
create or replace function private.in_session(at timestamptz default now()) returns boolean
language sql stable set search_path = '' as $$
  select case
    when (at at time zone 'America/New_York')::date between (select min(date) from public.market_sessions)
                                                        and (select max(date) from public.market_sessions)
      then exists (select 1 from public.market_sessions s where at >= s.open_at and at < s.close_at)
    else extract(isodow from at at time zone 'America/New_York') < 6
         and (at at time zone 'America/New_York')::time >= time '09:30'
         and (at at time zone 'America/New_York')::time < time '16:00'
  end;
$$;

-- Sends a plain-text email through Resend with the key the worker copied into Vault.
-- Returns the pg_net request id, or null with the reason in `why`.
create or replace function private.send_email(recipient text, subject text, body text, out request_id bigint, out why text)
language plpgsql security definer set search_path = '' as $$
declare
  api_key text := (select decrypted_secret from vault.decrypted_secrets where name = 'watchdog_resend_key');
  sender  text := (select decrypted_secret from vault.decrypted_secrets where name = 'watchdog_email_from');
begin
  if coalesce(recipient, '') = '' then why := 'No notify email in Settings'; return; end if;
  if api_key is null or sender is null then why := 'No Resend key on the Sprite (RESEND_API_KEY and ALERT_EMAIL_FROM)'; return; end if;
  request_id := net.http_post(
    url := 'https://api.resend.com/emails',
    headers := jsonb_build_object('Authorization', 'Bearer ' || api_key, 'Content-Type', 'application/json'),
    body := jsonb_build_object('from', sender, 'to', jsonb_build_array(recipient), 'subject', subject, 'text', body)
  );
end;
$$;

-- Every 5 minutes: is the worker alive during market hours?
create or replace function private.watchdog_check() returns void
language plpgsql security definer set search_path = '' as $$
declare
  w record;
  ev uuid;
  sent record;
  silent_for interval;
begin
  for w in select ws.user_id, ws.heartbeat_at, s.notify_email from public.worker_state ws left join public.settings s using (user_id) loop
    silent_for := now() - w.heartbeat_at;  -- null when it never reported in
    if silent_for is not null and silent_for <= interval '10 minutes' then
      update public.watchdog_events set resolved_at = now()
       where user_id = w.user_id and kind = 'worker_silent' and resolved_at is null;
    elsif private.in_session() then
      insert into public.watchdog_events (user_id, kind, severity, message, detail)
      values (w.user_id, 'worker_silent', 'critical',
              case when w.heartbeat_at is null then 'The worker has never reported in. Fills, alerts and scans are not running.'
                   else 'The worker has not reported in since ' || to_char(w.heartbeat_at at time zone 'Asia/Kolkata', 'HH24:MI') ||
                        ' IST, during market hours. Fills, alerts and scans are not running. Check the Sprite.' end,
              jsonb_build_object('heartbeat_at', w.heartbeat_at))
      on conflict (user_id, kind) where resolved_at is null do nothing
      returning id into ev;
      if ev is not null then
        select * into sent from private.send_email(w.notify_email, 'Day Trading Desk: the worker has stopped',
          'The worker has not reported in for ' || coalesce(extract(epoch from silent_for)::int / 60 || ' minutes', 'a while') ||
          ' while the market is open. Fills are not being recorded, alerts will not ring and scans will not run.' || chr(10) || chr(10) ||
          'Open the Sprite and check the worker service, then the Settings page of the desk.' || chr(10) || chr(10) ||
          'You will get one message per incident. Settings shows when it clears.');
        update public.watchdog_events set notified_at = case when sent.request_id is not null then now() end,
               notify_error = sent.why, detail = detail || jsonb_build_object('request_id', sent.request_id)
         where id = ev;
      end if;
    end if;
  end loop;
end;
$$;

-- A test email from the Settings page, through the same path the watchdog uses. At most one every 2 minutes.
create or replace function public.watchdog_test() returns text
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  addr text;
  sent record;
begin
  if uid is null then raise exception 'Sign in again.'; end if;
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

-- What Resend answered to your latest test email (pg_net keeps answers for a few hours).
create or replace function public.watchdog_test_result() returns table (sent_at timestamptz, status_code int, error text)
language sql security definer set search_path = '' as $$
  select e.opened_at, r.status_code, coalesce(e.notify_error, r.error_msg, case when r.status_code >= 300 then left(r.content, 300) end)
    from public.watchdog_events e
    left join net._http_response r on r.id = (e.detail ->> 'request_id')::bigint
   where e.user_id = (select auth.uid()) and e.kind = 'test'
   order by e.opened_at desc limit 1;
$$;

revoke execute on function private.in_session(timestamptz), private.send_email(text, text, text), private.watchdog_check() from public, anon, authenticated;
revoke execute on function public.watchdog_test(), public.watchdog_test_result() from public, anon;
grant execute on function public.watchdog_test(), public.watchdog_test_result() to authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'desk-watchdog';
select cron.schedule('desk-watchdog', '*/5 * * * *', 'select private.watchdog_check()');
