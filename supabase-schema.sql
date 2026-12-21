-- Capsule, Supabase schema
--
-- Safe to run as many times as you like. Every statement is idempotent:
-- tables use "if not exists", and each policy is dropped before it is
-- recreated, because Postgres has no "create policy if not exists" and a
-- duplicate would otherwise abort the whole script partway through.

create table if not exists public.entries (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  type text not null check (type in ('journal', 'recall')),
  recall_of uuid,
  date timestamptz not null,
  text text not null,
  metrics jsonb,
  recall_comparison jsonb,
  photo_ids jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.entries enable row level security;

drop policy if exists "users manage own entries" on public.entries;
create policy "users manage own entries"
  on public.entries for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create index if not exists entries_user_date on public.entries (user_id, date);

create table if not exists public.activity_log (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  date timestamptz not null,
  kind text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.activity_log enable row level security;

drop policy if exists "users manage own activity" on public.activity_log;
create policy "users manage own activity"
  on public.activity_log for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Private photo storage. Each user's photos live under a folder named
-- with their user id; policies key off that first path segment.
insert into storage.buckets (id, name, public)
values ('photos', 'photos', false)
on conflict (id) do nothing;

drop policy if exists "users read own photos" on storage.objects;
create policy "users read own photos"
  on storage.objects for select
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "users upload own photos" on storage.objects;
create policy "users upload own photos"
  on storage.objects for insert
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "users update own photos" on storage.objects;
create policy "users update own photos"
  on storage.objects for update
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "users delete own photos" on storage.objects;
create policy "users delete own photos"
  on storage.objects for delete
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- Deletion audit trail.
--
-- Deliberately has NO foreign key to auth.users: a cascade would erase the
-- very record that proves the deletion happened. It stores a one-way hash
-- rather than the user id, so it can confirm "this account was deleted"
-- without retaining an identifier pointing back at a real person.
create table if not exists public.deletion_audit (
  id bigserial primary key,
  user_hash text not null,
  deleted_at timestamptz not null default now(),
  photos_removed integer not null default 0
);

-- RLS on with NO policy: denies every browser-side role outright. Only the
-- Edge Function's service_role key (which bypasses RLS) can write here, and
-- nothing can read it through the public API at all.
alter table public.deletion_audit enable row level security;

create index if not exists deletion_audit_hash on public.deletion_audit (user_hash);

-- Evening reminder preferences.
-- Opt-in only. Stores the address to send to and the last day a reminder
-- went out, so nobody is emailed twice in a day.
create table if not exists public.reminder_prefs (
  user_id uuid primary key references auth.users (id) on delete cascade default auth.uid(),
  email text not null,
  enabled boolean not null default false,
  send_hour_local integer not null default 19,
  last_reminded_on date,
  created_at timestamptz not null default now()
);

alter table public.reminder_prefs enable row level security;

drop policy if exists "users manage own reminder prefs" on public.reminder_prefs;
create policy "users manage own reminder prefs"
  on public.reminder_prefs for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Timezone for evening reminders. Without it "7pm" would mean 7pm in whatever
-- zone the server happens to run in, which for most users is the middle of the
-- night. Captured from the browser when reminders are switched on.
alter table public.reminder_prefs
  add column if not exists timezone text not null default 'UTC';

-- ---------------------------------------------------------------------------
-- Care centre accounts: one sign-in, many people.
--
-- A centre signs up once and keeps a resident's Capsule for each person it
-- looks after. Everything a resident writes carries their profile id, and
-- every read is filtered to it, so nothing of one resident's can be served
-- under another's name. Personal accounts write no profile id at all, which
-- is why every column added here is nullable: an existing journal needs no
-- migration and keeps working untouched.
-- ---------------------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  name text not null,
  dob date,
  photo_id text,
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists "users manage own profiles" on public.profiles;
create policy "users manage own profiles"
  on public.profiles for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create index if not exists profiles_user_name on public.profiles (user_id, name);

-- What staff may see about a resident without that resident being there.
-- Null reads as the narrow setting, so a row written before this existed
-- does not quietly show more than it should. See js/profiles.js.
alter table public.profiles add column if not exists staff_access text;

-- Which resident each row belongs to. Null means the account holder's own
-- journal, which is what a personal account has and all it ever has.
alter table public.entries add column if not exists profile_id uuid;
alter table public.activity_log add column if not exists profile_id uuid;

create index if not exists entries_user_profile on public.entries (user_id, profile_id, date);
create index if not exists activity_user_profile on public.activity_log (user_id, profile_id, date);

-- Per-person state that is not an entry: the streak, which activities were
-- chosen today, whether the week has been shown. Kept here rather than only
-- on the device so a resident's streak survives the centre picking up a
-- different tablet. One row per person per key.
--
-- A primary key cannot contain a NULL: Postgres makes every column in one
-- NOT NULL, whether or not it says so. Personal accounts have no resident,
-- so writing profile_id as NULL here was rejected outright, which silently
-- cost them every streak, rhythm and "already seen this" the cloud was
-- supposed to keep. "The account holder themselves" is written as this
-- fixed id instead. cloud.js sends it for a personal account; entries and
-- activity_log are not affected, because there profile_id is an ordinary
-- nullable column and NULL still means the account holder.
create table if not exists public.profile_state (
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  profile_id uuid not null default '00000000-0000-0000-0000-000000000000',
  key text not null,
  value jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, profile_id, key)
);

-- For a database created before the line above said so.
alter table public.profile_state
  alter column profile_id set default '00000000-0000-0000-0000-000000000000';

alter table public.profile_state enable row level security;

drop policy if exists "users manage own profile state" on public.profile_state;
create policy "users manage own profile state"
  on public.profile_state for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Who has finished their list, and on which day.
--
-- Written by the app when a person completes everything. The evening
-- reminder needs the opposite question, "who has not", and the people it
-- most needs to name are exactly the ones who have written nothing at all
-- today. Asking for the absence of a row answers that; working it out from
-- entries and activities would mean keeping a second copy of the rules in
-- daily.js, server side, in SQL, where it would quietly drift.
--
-- profile_id carries the same fixed id for a personal account as
-- profile_state does, and for the same reason: it is part of the key.
create table if not exists public.daily_completion (
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  profile_id uuid not null default '00000000-0000-0000-0000-000000000000',
  day date not null,
  completed_at timestamptz not null default now(),
  primary key (user_id, profile_id, day)
);

alter table public.daily_completion
  alter column profile_id set default '00000000-0000-0000-0000-000000000000';

alter table public.daily_completion enable row level security;

drop policy if exists "users manage own completion" on public.daily_completion;
create policy "users manage own completion"
  on public.daily_completion for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create index if not exists completion_user_day on public.daily_completion (user_id, day);

-- How many people use Capsule, which is not the same as how many accounts
-- exist.
--
-- An account is one email address. A care centre signs up once and may have
-- forty residents behind that single email, each with their own journal,
-- streak and activities. Counting auth.users would report that centre as
-- one user, which is the thing this answers instead.
--
-- Which kind an account is lives on the device, not in the database (see
-- accountType in js/profiles.js), so it is inferred here the only way the
-- server can: an account holding at least one resident is a centre, and an
-- account holding none is somebody journaling for themselves.
--
-- Read the columns as:
--   accounts          email addresses signed up, centres counted once
--   personal_accounts accounts with no residents behind them
--   centre_accounts   accounts with at least one resident
--   residents         people added by centres, across every centre
--   people            personal_accounts + residents, the headline figure
--   people_who_wrote  of those, how many have ever saved an entry
--   people_active_30d how many saved one in the last 30 days
--
-- One caveat worth knowing before quoting the headline: a centre that has
-- signed up but not yet added anybody looks identical to a personal
-- account from here, so it counts as one person until its first resident.
--
-- Run it with:  select * from public.capsule_user_counts();
drop function if exists public.capsule_user_counts();
create function public.capsule_user_counts()
returns table (
  accounts bigint,
  personal_accounts bigint,
  centre_accounts bigint,
  residents bigint,
  people bigint,
  people_who_wrote bigint,
  people_active_30d bigint
)
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
begin
  return query
  with centres as (
    select distinct user_id from public.profiles
  ),
  solo as (
    select u.id from auth.users u
    where not exists (select 1 from centres c where c.user_id = u.id)
  ),
  -- One row per person who has ever written. A resident is their own
  -- person; an entry carrying no profile_id belongs to the account holder.
  -- The same pair shape makes both countable in one go.
  wrote as (
    select distinct user_id,
           coalesce(profile_id, '00000000-0000-0000-0000-000000000000'::uuid) as who
    from public.entries
  ),
  recent as (
    select distinct user_id,
           coalesce(profile_id, '00000000-0000-0000-0000-000000000000'::uuid) as who
    from public.entries
    where entries.date >= now() - interval '30 days'
  )
  select
    (select count(*) from auth.users),
    (select count(*) from solo),
    (select count(*) from centres),
    (select count(*) from public.profiles),
    (select count(*) from solo) + (select count(*) from public.profiles),
    (select count(*) from wrote),
    (select count(*) from recent);
end;
$$;

-- Counts of real people are not something a signed-in resident or a
-- stranger with the anon key has any business reading, so nobody gets to
-- call this over the API. The SQL editor runs as the owner and is
-- unaffected, which is where it is meant to be run.
revoke all on function public.capsule_user_counts() from public;
revoke all on function public.capsule_user_counts() from anon, authenticated;
