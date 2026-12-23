import { getCache } from "@vercel/functions";
import { QUESTIONS } from "./questions.ts";
import { pool } from "./db.ts";

// 0 is mixed, and 1 to 3 are the levels in questions.ts.
export type Item = {
  level: number;
  text: string;
  code: string;
  options: string[];
  picked: number | null;
  right?: number; // right and why are left out until the answer is allowed to be known
  why?: string;
};
export type Round = { id: string | null; level: number; retry: boolean; items: Item[] };
export type BoardRow = { rank: number; points: number; name: string; image: string | null; me: boolean };

// A row of the round table. See schema.sql.
type RoundRow = {
  id: string;
  user_id: string;
  level: number;
  retry: boolean;
  qids: number[];
  ord: number[][];
  answers: number[];
  started_at: Date;
  finished_at: Date | null;
};

// Everything here that uses the database is only called once sign-in is set up, which needs one.
const db = pool!;

const SIZE = 10;
const all = QUESTIONS.map((_, i) => i);

function shuffle<T>(list: T[]): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const newOrder = (qids: number[]) => qids.map(() => shuffle([0, 1, 2, 3]));
const ofLevel = (level: number) => all.filter((i) => !level || QUESTIONS[i][0] === level);

// One question as the page sees it. The answer is only included once it's allowed to be known.
function view(qid: number, order: number[], picked: number | null | undefined, reveal: boolean): Item {
  const [level, text, code, options, why] = QUESTIONS[qid];
  const item = { level, text, code, options: order.map((i) => options[i]), picked: picked == null ? null : order.indexOf(picked) };
  return reveal ? { ...item, right: order.indexOf(0), why } : item;
}
const roundView = (r: RoundRow): Round => ({
  id: r.id, level: r.level, retry: r.retry, items: r.qids.map((q, n) => view(q, r.ord[n], r.answers[n], n < r.answers.length)),
});

// Signed-out rounds are checked in the browser and never saved.
export function practice(level: number): Round {
  const qids = shuffle(ofLevel(level)).slice(0, SIZE);
  const ord = newOrder(qids);
  return { id: null, level, retry: false, items: qids.map((q, n) => view(q, ord[n], null, true)) };
}

// After a rollback, a saved round can have questions that this older code doesn't know. It's treated as if it weren't there.
const playable = (r: RoundRow | undefined): r is RoundRow => Boolean(r?.qids.every((q) => q in QUESTIONS));

const latest = async (userId: string): Promise<RoundRow | undefined> =>
  (await db.query<RoundRow>("select * from round where user_id = $1 order by started_at desc limit 1", [userId])).rows[0];

export async function current(userId: string): Promise<Round | null> {
  const r = await latest(userId);
  return playable(r) ? roundView(r) : null;
}

export async function best(userId: string): Promise<Record<string, number>> {
  const { rows } = await db.query<{ level: number; score: number }>(
    `select level, max((select count(*) from unnest(answers) a where a = 0))::int as score
     from round where user_id = $1 and finished_at is not null and not retry group by level`, [userId]);
  return Object.fromEntries(rows.map((r) => [r.level, r.score]));
}

export async function start(userId: string, level: number, retry: boolean): Promise<Round> {
  const last = await latest(userId);
  let qids: number[] = [];
  if (retry && playable(last) && last.finished_at) {
    qids = shuffle(last.qids.filter((_, n) => last.answers[n] !== 0));
    level = last.level;
  }
  const isRetry = qids.length > 0;
  if (!isRetry) {
    // Anything you haven't got right yet comes first, then what you've got right least often.
    const { rows } = await db.query<{ qid: number; known: number }>(
      `select qid, case when (array_agg(ok order by at desc))[1] then count(*) filter (where ok) else 0 end::int as known
       from answer where user_id = $1 group by qid`, [userId]);
    const known = new Map(rows.map((r) => [r.qid, r.known]));
    qids = shuffle(shuffle(ofLevel(level)).sort((a, b) => (known.get(a) || 0) - (known.get(b) || 0)).slice(0, SIZE));
  }
  await db.query("delete from round where user_id = $1 and finished_at is null", [userId]);
  const { rows } = await db.query<RoundRow>(
    "insert into round (user_id, level, retry, qids, ord) values ($1, $2, $3, $4, $5) returning *",
    [userId, level, isRetry, qids, JSON.stringify(newOrder(qids))]);
  return roundView(rows[0]);
}

// Returns null if that question isn't the next one, for example because another device got there first. Sending the same
// answer again is fine and gets the same result, because the first reply may have been lost on the way.
export async function answer(userId: string, roundId: string, n: number, pick: number): Promise<Item | null> {
  const { rows: [r] } = await db.query<RoundRow>("select * from round where id = $1 and user_id = $2", [roundId, userId]);
  if (!playable(r) || n >= r.qids.length) return null;
  const choice = r.ord[n][pick];
  const { rowCount } = await db.query(
    `with upd as (
       update round set answers = array_append(answers, $3::int),
         finished_at = case when cardinality(answers) + 1 = cardinality(qids) then now() end
       where id = $1 and user_id = $2 and cardinality(answers) = $4::int
       returning user_id, retry
     )
     insert into answer (user_id, qid, ok, retry) select user_id, $5::int, $3::int = 0, retry from upd`,
    [roundId, userId, choice, n, r.qids[n]]);
  if (!rowCount) {
    const { rows: [now] } = await db.query<RoundRow>("select * from round where id = $1", [roundId]);
    if (now?.answers[n] !== choice) return null;
  }
  return view(r.qids[n], r.ord[n], choice, true);
}

// Each question counts once per period: 1 point for basics, 2 for everyday, 3 for deep. Ties go to whoever got there first.
export async function board(userId: string | undefined, week: boolean): Promise<BoardRow[]> {
  const { rows } = await db.query<Omit<BoardRow, "me"> & { me: boolean | null }>(
    `with firsts as (
       select user_id, qid, min(at) as at from answer
       where ok and not retry and ($1::boolean is false or at >= date_trunc('week', now() at time zone 'UTC') at time zone 'UTC')
       group by user_id, qid
     ), totals as (
       select user_id, sum(p.points)::int as points, max(at) as at
       from firsts join unnest($2::int[], $3::int[]) as p(qid, points) using (qid) group by user_id
     ), ranked as (select *, row_number() over (order by points desc, at) as rank from totals)
     select r.rank::int, r.points, u.name, u.image, r.user_id = $4 as me
     from ranked r join "user" u on u.id = r.user_id
     where r.rank <= 20 or r.user_id = $4 order by r.rank`,
    [week, all, all.map((i) => QUESTIONS[i][0]), userId || ""]);
  return rows.map((r) => ({ ...r, me: Boolean(r.me) }));
}

// Signed-out visitors share a saved copy. Neon only sleeps after 5 quiet minutes and has a monthly limit on time awake, so
// without this, one bot could use up the month. Hobby projects share one cache, so the namespace
// has the project's name. It also has the deployment, so that previews and newer code never see each other's copy.
const cache = getCache({ namespace: `gitkno-${process.env.VERCEL_DEPLOYMENT_ID || "local"}` });
const BOARD_SECONDS = 15 * 60;
const boardKey = (week: boolean) => (week ? "board-week" : "board-all");

export async function publicBoard(week: boolean): Promise<BoardRow[]> {
  const saved = (await cache.get(boardKey(week)).catch(() => null)) as BoardRow[] | null | undefined;
  if (saved) return saved;
  const rows = await board(undefined, week);
  await cache.set(boardKey(week), rows, { ttl: BOARD_SECONDS }).catch((e) => console.error("Couldn't save the leaderboard:", e));
  return rows;
}
export const clearPublicBoard = () => Promise.all([true, false].map((week) => cache.delete(boardKey(week))));

export async function forget(userId: string): Promise<void> {
  await db.query('delete from "user" where id = $1', [userId]);
  await clearPublicBoard().catch((e) => console.error("Couldn't clear the saved leaderboard:", e));
}
