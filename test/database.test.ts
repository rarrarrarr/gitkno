// The API with sign-in and a database. Needs TEST_DATABASE_URL and is skipped without it. It deletes everything, so it
// never looks at DATABASE_URL and refuses anything that isn't on this computer.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import type { Pool } from "pg";
import type { BoardRow, Item, Round, State } from "../lib/api-types.ts";

const url = process.env.TEST_DATABASE_URL;
const SITE = "http://localhost:3000";

const secret = "only-for-tests-0123456789-0123456789";
const skip = !url && "TEST_DATABASE_URL isn't set";

function useTestDatabase(): void {
  assert.ok(["localhost", "127.0.0.1"].includes(new URL(url!).hostname), "TEST_DATABASE_URL must be a local database");
  Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_URL: SITE, BETTER_AUTH_SECRET: secret, GITHUB_CLIENT_ID: "test", GITHUB_CLIENT_SECRET: "test" });
  delete process.env.VERCEL_ENV;
}
const migrate = (env = process.env) => execFileSync(process.execPath, ["migrate.ts"], { env });

describe("migrations", { skip }, () => {
  const files = readdirSync("migrations").sort();
  const names = files.map((f) => f.replace(".sql", ""));
  let pool: Pool;
  const recorded = async () => (await pool.query<{ name: string }>("select name from pgmigrations order by id")).rows.map((r) => r.name);

  before(async () => {
    useTestDatabase();
    pool = (await import("../lib/db.ts")).pool!;
  });

  // This is how the live database started out, so every later migration gets tried on tables that already have data.
  test("the first version's data survives every migration", async () => {
    await pool.query("drop schema public cascade");
    await pool.query("create schema public");
    const { getMigrations } = await import("better-auth/db/migration");
    await (await getMigrations((await import("../lib/auth.ts")).auth!.options)).runMigrations();
    await pool.query(readFileSync(join("migrations", files[0]), "utf8"));
    await pool.query(`insert into "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") values ('old', 'old', 'old@example.invalid', true, now(), now())`);
    await pool.query("insert into round (user_id, level, qids, ord, answers) values ('old', 0, '{0,1,2}', '[[0,1,2,3],[3,2,1,0],[1,0,2,3]]', '{0,2}')");
    await pool.query("insert into answer (user_id, qid, ok, retry) values ('old', 0, true, false), ('old', 1, false, false)");

    migrate();
    assert.deepEqual(await recorded(), names);
    const quiz = await import("../lib/quiz.ts");
    assert.deepEqual((await quiz.current("old"))?.items.map((q) => q.picked), [0, 1, null]);
    assert.deepEqual((await quiz.board("old", false)).map((r) => [r.name, r.points > 0]), [["old", true]]);

    migrate();
    assert.deepEqual(await recorded(), names, "each one runs only once");
  });

  test("a migration that fails is undone, along with the ones before it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "migrations-"));
    const client = await pool.connect();
    try {
      cpSync("migrations", dir, { recursive: true });
      writeFileSync(join(dir, "998_fine.sql"), "create table fine (id int);");
      writeFileSync(join(dir, "999_broken.sql"), "create table half (id int); alter table missing add column x int;");
      const { applyMigrations } = await import("../lib/migrations.ts");
      await assert.rejects(applyMigrations(client, dir), /missing/);
      assert.deepEqual(await recorded(), names);
      assert.deepEqual((await pool.query("select to_regclass('fine') as fine, to_regclass('half') as half")).rows, [{ fine: null, half: null }]);
    } finally {
      client.release();
      rmSync(dir, { recursive: true });
    }
  });
});

describe("signed in", { skip }, () => {
  let pool: Pool;
  let call: (cookie: string, method: string, path: string, body?: unknown, headers?: Record<string, string>) => Promise<Response>;
  let signUp: (name: string) => Promise<string>;

  before(async () => {
    useTestDatabase();
    migrate();

    pool = (await import("../lib/db.ts")).pool!;
    const { default: api } = await import("../api/index.ts");
    const { betterAuth } = await import("better-auth");
    const { testUtils } = await import("better-auth/plugins");
    // The same settings as the real one, plus a way to sign in without GitHub.
    const { test: helpers } = await betterAuth({ ...(await import("../lib/auth.ts")).auth!.options, plugins: [testUtils()] }).$context;

    call = async (cookie, method, path, body, headers) =>
      api.fetch(new Request(`${SITE}/api/${path}`, {
        method,
        headers: { cookie, origin: SITE, ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      }));
    signUp = async (name) => {
      await pool.query(`insert into "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") values ($1, $1, $2, true, now(), now())`, [name, `${name}@example.invalid`]);
      return (await helpers.getAuthHeaders({ userId: name })).get("cookie")!;
    };
  });
  beforeEach(async () => {
    await pool.query('delete from "user"');
    await (await import("../lib/quiz.ts")).clearPublicBoard();
  });
  after(() => pool?.end());

  async function start(cookie: string, level: number, retry = false): Promise<Round> {
    const res = await call(cookie, "POST", "round", { level, retry });
    assert.equal(res.status, 200);
    return (await res.json()) as Round;
  }
  // Which button is right for each question. The API doesn't say, so this reads it from the database.
  async function key(round: Round): Promise<number[]> {
    const { rows } = await pool.query<{ ord: number[][] }>("select ord from round where id = $1", [round.id]);
    return rows[0].ord.map((order) => order.indexOf(0));
  }
  // Answers the whole round, getting the first `right` questions right.
  async function play(cookie: string, round: Round, right: number): Promise<void> {
    const answers = await key(round);
    for (let n = 0; n < round.items.length; n++) {
      const pick = n < right ? answers[n] : (answers[n] + 1) % 4;
      const res = await call(cookie, "POST", "answer", { round: round.id, n, pick });
      assert.equal(res.status, 200);
      const item = (await res.json()) as Item;
      assert.equal(item.picked, pick);
      assert.equal(item.right, answers[n]);
      assert.ok(item.why);
    }
  }
  const state = async (cookie: string) => (await (await call(cookie, "GET", "state")).json()) as State;
  const board = async (cookie: string, span = "week") => (await (await call(cookie, "GET", `board?span=${span}`)).json()) as BoardRow[];

  test("preview builds add made-up players, and other builds don't", async () => {
    const { PREVIEW_DATABASE_URL, VERCEL_ENV, ...normal } = process.env;
    const players = async () => (await pool.query(`select 1 from "user"`)).rowCount;
    migrate(normal);
    assert.equal(await players(), 0);

    // Twice, because every build replaces them. The other database doesn't exist, so using it would fail.
    const preview = { ...normal, VERCEL_ENV: "preview", PREVIEW_DATABASE_URL: url, DATABASE_URL: "postgres://x:x@production.invalid/x", GITHUB_CLIENT_ID: "" };
    for (let i = 0; i < 2; i++) migrate(preview);
    assert.equal(await players(), 25);
    const [week, all] = [await board(""), await board("", "all")];
    assert.equal(week.length, 20);
    assert.equal(new Set(all.map((r) => r.points)).size, 20, "everyone has a different score");
    assert.ok(all[0].points > week[0].points);
    assert.deepEqual(week.filter((r) => !r.image?.startsWith("https://")).map((r) => r.name), ["detached-ed"], "one has no picture");
  });

  test("a round is saved, and answers stay hidden until given", async () => {
    const ann = await signUp("ann");
    assert.equal((await state(ann)).round, null);
    const round = await start(ann, 2);
    assert.equal(round.items.length, 10);
    assert.ok(round.items.every((q) => q.level === 2 && q.right === undefined && q.why === undefined));

    await call(ann, "POST", "answer", { round: round.id, n: 0, pick: 0 });
    const saved = await state(ann);
    assert.equal(saved.user?.name, "ann");
    assert.equal(saved.round?.id, round.id);
    assert.equal(saved.round?.items[0].picked, 0);
    assert.ok(saved.round?.items.slice(1).every((q) => q.picked === null && q.right === undefined));
  });

  test("finishing a round sets the best score, and a worse one doesn't lower it", async () => {
    const ann = await signUp("ann");
    await play(ann, await start(ann, 1), 7);
    assert.deepEqual((await state(ann)).best, { 1: 7 });
    await play(ann, await start(ann, 1), 4);
    assert.deepEqual((await state(ann)).best, { 1: 7 });
  });

  test("a retry has only the missed questions and never scores", async () => {
    const ann = await signUp("ann");
    const first = await start(ann, 1);
    await play(ann, first, 7);
    const retry = await start(ann, 1, true);
    assert.equal(retry.retry, true);
    assert.deepEqual(retry.items.map((q) => q.text).sort(), first.items.slice(7).map((q) => q.text).sort());
    await play(ann, retry, 3);
    assert.deepEqual((await state(ann)).best, { 1: 7 });
    assert.equal((await board(ann))[0].points, 7);
  });

  test("a new round starts with questions not yet answered right", async () => {
    const ann = await signUp("ann");
    const { QUESTIONS } = await import("../lib/questions.ts");
    const first = await start(ann, 1);
    await play(ann, first, 10);
    const seen = new Set(first.items.map((q) => q.text));
    const fresh = (await start(ann, 1)).items.filter((q) => !seen.has(q.text)).length;
    assert.equal(fresh, Math.min(10, QUESTIONS.filter((q) => q[0] === 1).length - 10));
  });

  test("two answers to the same question at once save only one", async () => {
    const ann = await signUp("ann");
    const round = await start(ann, 1);
    const all = await Promise.all([0, 1, 2, 3].map((pick) => call(ann, "POST", "answer", { round: round.id, n: 0, pick })));
    assert.deepEqual(all.map((r) => r.status).sort(), [200, 409, 409, 409]);
    assert.equal((await pool.query("select 1 from answer")).rowCount, 1);
    assert.equal((await call(ann, "POST", "answer", { round: round.id, n: 5, pick: 0 })).status, 409, "skipping ahead");
  });

  test("sending the same answer again gives the same result and counts once", async () => {
    const ann = await signUp("ann");
    const round = await start(ann, 1);
    const pick = (await key(round))[0];
    const send = async (n: number, p: number) => call(ann, "POST", "answer", { round: round.id, n, pick: p });
    const replies = await Promise.all([send(0, pick), send(0, pick), send(0, pick)]);
    replies.push(await send(0, pick));
    assert.deepEqual(replies.map((r) => r.status), [200, 200, 200, 200]);
    const items = await Promise.all(replies.map((r) => r.json()));
    for (const item of items) assert.deepEqual(item, items[0]);
    assert.equal((await pool.query("select 1 from answer")).rowCount, 1);
    assert.equal((await send(0, (pick + 1) % 4)).status, 409, "changing the answer");

    assert.equal((await send(1, 0)).status, 200);
    assert.equal((await send(0, pick)).status, 200, "an earlier answer, once more");
    assert.equal((await board(ann))[0].points, 1 + Number((await state(ann)).round!.items[1].right === 0));
  });

  test("a round with questions this version doesn't know is replaced", async () => {
    const ann = await signUp("ann");
    for (const finished of [false, true]) {
      const round = await start(ann, 1);
      if (finished) await play(ann, round, 5);
      await pool.query("update round set qids[10] = 9999 where id = $1", [round.id]);
      assert.equal((await state(ann)).round, null);
      assert.equal((await call(ann, "POST", "answer", { round: round.id, n: 9, pick: 0 })).status, 409);
      const next = await start(ann, 1, true);
      assert.equal(next.items.length, 10);
      assert.equal(next.retry, false);
      assert.equal((await state(ann)).round?.id, next.id);
    }
  });

  test("the leaderboard counts each question once, weighted by level", async () => {
    const [ann, bob] = [await signUp("ann"), await signUp("bob")];
    await play(ann, await start(ann, 1), 10);
    await play(bob, await start(bob, 3), 4);
    assert.deepEqual((await board(ann)).map((r) => [r.rank, r.name, r.points, r.me]), [[1, "bob", 12, false], [2, "ann", 10, true]]);
    assert.ok((await board("")).every((r) => !r.me), "signed out");

    await pool.query("insert into answer (user_id, qid, ok, retry) select user_id, qid, ok, retry from answer where user_id = 'ann'");
    assert.equal((await board(ann)).find((r) => r.me)?.points, 10, "the same questions again");
  });

  test("this week leaves out older answers, and all time keeps them", async () => {
    const ann = await signUp("ann");
    await play(ann, await start(ann, 1), 5);
    await pool.query("update answer set at = at - interval '8 days'");
    assert.deepEqual(await board(ann), []);
    assert.equal((await board(ann, "all"))[0].points, 5);
  });

  test("signed-out visitors share a saved leaderboard for 15 minutes", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const names = async (cookie: string) => (await board(cookie)).map((r) => r.name).sort();
    const ann = await signUp("ann");
    await play(ann, await start(ann, 1), 5);
    assert.deepEqual(await names(""), ["ann"]);

    const bob = await signUp("bob");
    await play(bob, await start(bob, 1), 5);
    assert.deepEqual(await names(bob), ["ann", "bob"], "signed in is always live");
    t.mock.timers.tick(14 * 60_000);
    assert.deepEqual(await names(""), ["ann"], "still the saved copy");
    t.mock.timers.tick(2 * 60_000);
    assert.deepEqual(await names(""), ["ann", "bob"], "refreshed");
  });

  test("a signed-out visit leaves the database asleep", async (t) => {
    for (const span of ["week", "all"]) await board("", span);
    const connect = t.mock.method(pool, "connect");
    await state("");
    for (const span of ["week", "all", "week&x=1"]) await board("", span);
    assert.equal(connect.mock.callCount(), 0);
    await state(await signUp("ann"));
    assert.ok(connect.mock.callCount() > 0, "the check above can see connections");
  });

  test("nobody can answer someone else's round", async () => {
    const [ann, bob] = [await signUp("ann"), await signUp("bob")];
    const round = await start(ann, 1);
    assert.equal((await call(bob, "POST", "answer", { round: round.id, n: 0, pick: 0 })).status, 409);
    assert.equal((await state(ann)).round?.items[0].picked, null);
  });

  test("changes need a real session, the right site and valid input", async () => {
    const ann = await signUp("ann");
    const round = await start(ann, 1);
    assert.equal((await call("", "POST", "round", { level: 1 })).status, 401);
    assert.equal((await call(ann.slice(0, -8) + "AAAAA%3D", "POST", "round", { level: 1 })).status, 401, "forged cookie");
    const evil = { origin: "https://evil.example" };
    assert.equal((await call(ann, "POST", "auth/delete-user", {}, evil)).status, 403);
    // What a form on another site can send. Browsers don't let other sites send JSON.
    assert.equal((await call(ann, "POST", "round", { level: 1 }, { ...evil, "content-type": "text/plain" })).status, 403);
    assert.equal((await call(ann, "POST", "round", { level: 1 }, { "content-type": "text/plain" })).status, 400, "not sent as JSON");
    assert.equal((await state(ann)).round?.id, round.id, "nothing changed");
    assert.equal((await call(ann, "POST", "round", { level: 9 })).status, 400);
    assert.equal((await call(ann, "POST", "round")).status, 400);
    for (const bad of [{ round: "x" }, { n: -1 }, { pick: 4 }, { pick: "0" }]) {
      assert.equal((await call(ann, "POST", "answer", { round: round.id, n: 0, pick: 0, ...bad })).status, 400, JSON.stringify(bad));
    }
  });

  test("deleting an account removes everything about that person only", async () => {
    const [ann, bob] = [await signUp("ann"), await signUp("bob")];
    await play(ann, await start(ann, 1), 5);
    await play(bob, await start(bob, 1), 5);
    assert.equal((await board("")).length, 2);
    await pool.query(`update session set "createdAt" = now() - interval '50 days'`); // it must work long after signing in
    const res = await call(ann, "POST", "auth/delete-user", {});
    assert.equal(res.status, 200);
    assert.ok(res.headers.getSetCookie().some((c) => /session_token=;.*Max-Age=0/i.test(c)), "signed out");
    assert.deepEqual((await board("")).map((r) => r.name), ["bob"], "gone from the saved leaderboard too");
    assert.equal((await state(ann)).user, null);
    for (const table of ["round", "answer", "session"]) {
      const { rows } = await pool.query(`select distinct * from (select ${table === "session" ? '"userId"' : "user_id"} as who from ${table}) t`);
      assert.deepEqual(rows, [{ who: "bob" }], table);
    }
  });
});
