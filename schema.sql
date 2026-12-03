-- Run once in the Supabase SQL Editor for a NEW project.
-- Already set up before December 2026? Run update-2026-12.sql instead.

create table workouts (
  id text not null, -- the date, so there is one workout per day
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  date date not null,
  template text not null default '',
  note text not null default '',
  exercises jsonb, -- custom exercise order for the day; null = the workout's default list
  finished jsonb,  -- exercises marked Done that day
  completed bigint, -- when you tapped Complete workout (ms); null = not completed
  deleted boolean not null default false,
  updated_at bigint not null,
  primary key (user_id, id)
);

create table sets (
  id uuid not null,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  workout_id text not null,
  exercise text not null,
  set_no int not null check (set_no > 0),
  weight numeric(6,2) not null check (weight >= 0),
  reps int not null check (reps > 0),
  rir int not null check (rir between 0 and 10),
  deleted boolean not null default false,
  updated_at bigint not null,
  primary key (user_id, id),
  foreign key (user_id, workout_id) references workouts (user_id, id) on delete cascade
);

create table plans (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  days jsonb not null,
  start date not null,
  templates jsonb, -- your own workouts; null = the app's defaults
  updated_at bigint not null
);

create table weights (
  id text not null, -- the date: one weigh-in per day
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  kg numeric(5,2) not null check (kg > 0),
  deleted boolean not null default false,
  updated_at bigint not null,
  primary key (user_id, id)
);

-- Row level security: each signed-in user can only see and change their own rows.
alter table workouts enable row level security;
alter table sets enable row level security;
alter table plans enable row level security;
alter table weights enable row level security;

create policy own_workouts on workouts for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy own_sets on sets for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy own_plans on plans for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy own_weights on weights for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert, update, delete on workouts, sets, plans, weights to authenticated;
