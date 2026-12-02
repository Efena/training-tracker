-- Run once in the Supabase SQL Editor.

create table workouts (
  id text not null, -- the date, so there is one workout per day
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  date date not null,
  template text not null default '',
  note text not null default '',
  exercises jsonb, -- custom exercise order for the day; null = the workout's default list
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
  updated_at bigint not null
);

-- Row level security: each signed-in user can only see and change their own rows.
alter table workouts enable row level security;
alter table sets enable row level security;
alter table plans enable row level security;

create policy own_workouts on workouts for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy own_sets on sets for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy own_plans on plans for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert, update, delete on workouts, sets, plans to authenticated;

-- Already ran this file before December 2026? Run only this line instead:
-- alter table workouts add column if not exists exercises jsonb;
