-- People can ask for an account themselves. The owner decides: everyone waits for a yes, anyone may join, or nobody.

alter table public.members
  add column pending     boolean not null default false,  -- signed up, waiting for the owner; has no access
  add column self_joined boolean not null default false,
  add column told_owner  boolean not null default true,   -- the users service has pushed "new sign-up" to the owner
  add constraint pending_has_no_access check (not (pending and active));
grant select (pending) on public.members to authenticated;

-- One row, for the server only.
create table public.desk_access (
  id      boolean primary key default true check (id),
  signups text not null default 'ask' check (signups in ('ask', 'open', 'off'))
);
insert into public.desk_access default values;
alter table public.desk_access enable row level security;
revoke all on public.desk_access from anon, authenticated;
grant select, update on public.desk_access to service_role;
