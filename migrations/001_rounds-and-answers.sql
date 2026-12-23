-- Better Auth creates its own tables ("user", session, account) first. "if not exists" is here because the first databases
-- got these tables before migrations were recorded. Later migrations don't need it.
create table if not exists round (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references "user"(id) on delete cascade,
  level int not null,                    -- 0 mixed, 1 basics, 2 everyday, 3 deep
  retry boolean not null default false,  -- retries never score
  qids int[] not null,
  ord jsonb not null,                    -- shown order of the options, per question
  answers int[] not null default '{}',   -- option picked, 0 is the right one
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists round_user on round (user_id, started_at desc);

create table if not exists answer (
  id bigint generated always as identity primary key,
  user_id text not null references "user"(id) on delete cascade,
  qid int not null,
  ok boolean not null,
  retry boolean not null,
  at timestamptz not null default now()
);
create index if not exists answer_user on answer (user_id, qid, at desc);
create index if not exists answer_scoring on answer (at) where ok and not retry;
