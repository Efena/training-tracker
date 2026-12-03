-- Run once in the Supabase SQL Editor if you set up the database before December 2026.
-- Safe to run more than once. It only adds; nothing existing is changed or deleted.

-- Custom exercise order and finished exercises for each day.
alter table workouts add column if not exists exercises jsonb;
alter table workouts add column if not exists finished jsonb;
-- When you tapped Complete workout (added 3 December 2026).
alter table workouts add column if not exists completed bigint;

-- Your own versions of the workouts (edited in Settings).
alter table plans add column if not exists templates jsonb;

-- Bodyweight log: one weigh-in per day.
create table if not exists weights (
  id text not null, -- the date
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  kg numeric(5,2) not null check (kg > 0),
  deleted boolean not null default false,
  updated_at bigint not null,
  primary key (user_id, id)
);
alter table weights enable row level security;
drop policy if exists own_weights on weights;
create policy own_weights on weights for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on weights to authenticated;
