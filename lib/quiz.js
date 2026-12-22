import { QUESTIONS } from "./questions.js";
import { pool } from "./db.js";

const SIZE = 10;
const all = QUESTIONS.map((_, i) => i);

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const newOrder = (qids) => qids.map(() => shuffle([0, 1, 2, 3]));
const ofLevel = (level) => all.filter((i) => !level || QUESTIONS[i][0] === level);

// One question as the page sees it. The answer is only included once it's allowed to be known.
function view(qid, order, picked, reveal) {
  const [level, text, code, options, why] = QUESTIONS[qid];
  const item = { level, text, code, options: order.map((i) => options[i]), picked: picked == null ? null : order.indexOf(picked) };
  return reveal ? { ...item, right: order.indexOf(0), why } : item;
}
const roundView = (r) =>
  r && { id: r.id, level: r.level, retry: r.retry, items: r.qids.map((q, n) => view(q, r.ord[n], r.answers[n], n < r.answers.length)) };

// Signed-out rounds are checked in the browser and never saved.
export function practice(level) {
  const qids = shuffle(ofLevel(level)).slice(0, SIZE);
  const ord = newOrder(qids);
  return { id: null, level, retry: false, items: qids.map((q, n) => view(q, ord[n], null, true)) };
}

const latest = async (userId) =>
  (await pool.query("select * from round where user_id = $1 order by started_at desc limit 1", [userId])).rows[0];

export const current = async (userId) => roundView(await latest(userId));

export async function best(userId) {
  const { rows } = await pool.query(
    `select level, max((select count(*) from unnest(answers) a where a = 0))::int as score
     from round where user_id = $1 and finished_at is not null and not retry group by level`, [userId]);
  return Object.fromEntries(rows.map((r) => [r.level, r.score]));
}

export async function start(userId, level, retry) {
  const last = await latest(userId);
  let qids = [];
  if (retry && last?.finished_at) {
    qids = shuffle(last.qids.filter((_, n) => last.answers[n] !== 0));
    level = last.level;
  }
  const isRetry = qids.length > 0;
  if (!isRetry) {
    // Anything you haven't got right yet comes first, then what you've got right least often.
    const { rows } = await pool.query(
      `select qid, case when (array_agg(ok order by at desc))[1] then count(*) filter (where ok) else 0 end::int as known
       from answer where user_id = $1 group by qid`, [userId]);
    const known = new Map(rows.map((r) => [r.qid, r.known]));
    qids = shuffle(shuffle(ofLevel(level)).sort((a, b) => (known.get(a) || 0) - (known.get(b) || 0)).slice(0, SIZE));
  }
  await pool.query("delete from round where user_id = $1 and finished_at is null", [userId]);
  const { rows } = await pool.query(
    "insert into round (user_id, level, retry, qids, ord) values ($1, $2, $3, $4, $5) returning *",
    [userId, level, isRetry, qids, JSON.stringify(newOrder(qids))]);
  return roundView(rows[0]);
}

// Returns null if that question isn't the next one, for example because another device got there first.
export async function answer(userId, roundId, n, pick) {
  const { rows: [r] } = await pool.query("select * from round where id = $1 and user_id = $2", [roundId, userId]);
  if (!r || n >= r.qids.length) return null;
  const choice = r.ord[n][pick];
  const { rowCount } = await pool.query(
    `with upd as (
       update round set answers = array_append(answers, $3::int),
         finished_at = case when cardinality(answers) + 1 = cardinality(qids) then now() end
       where id = $1 and user_id = $2 and cardinality(answers) = $4::int
       returning user_id, retry
     )
     insert into answer (user_id, qid, ok, retry) select user_id, $5::int, $3::int = 0, retry from upd`,
    [roundId, userId, choice, n, r.qids[n]]);
  return rowCount ? view(r.qids[n], r.ord[n], choice, true) : null;
}

// Each question counts once per period: 1 point for basics, 2 for everyday, 3 for deep. Ties go to whoever got there first.
export async function board(userId, week) {
  const { rows } = await pool.query(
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

export const forget = (userId) => pool.query('delete from "user" where id = $1', [userId]);
