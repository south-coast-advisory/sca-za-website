-- SCA-ZA: website stats (28 Nov 2026, same as Cabana Mio, CPE and SCA Properties).
-- Run once in the Supabase SQL editor. Safe to run again.
--   site_events: one row per page view: page, source, phone or computer, country, seconds on screen.
--   No IP address and no cookies; "visitor" is a daily scrambled code. Rows older than 13 months are deleted.

create table if not exists public.site_events (
  id       uuid primary key,
  at       timestamptz not null default now(),
  path     text not null,
  source   text,
  ref_host text,
  device   text,
  country  text,
  visitor  text not null,
  seconds  integer not null default 0
);
create index if not exists site_events_at on public.site_events (at);
alter table public.site_events enable row level security;
