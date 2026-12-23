// The API with nothing set up. Runs anywhere, including in the Vercel build, so it must never reach a real database.
import assert from "node:assert/strict";
import { before, test } from "node:test";
import type { Round } from "../lib/api-types.ts";

for (const k of ["VERCEL_ENV", "VERCEL_PROJECT_PRODUCTION_URL", "BETTER_AUTH_URL", "DATABASE_URL", "PREVIEW_DATABASE_URL", "BETTER_AUTH_SECRET", "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"]) delete process.env[k];

let get: (path: string, init?: RequestInit) => Promise<Response>;
before(async () => {
  const { default: api } = await import("../api/index.ts"); // imported here so the lines above run first
  get = async (path, init) => api.fetch(new Request(`http://localhost:3000/api/${path}`, { headers: { origin: "http://localhost:3000" }, ...init }));
});

test("state says that sign-in isn't ready", async () => {
  const res = await get("state");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.deepEqual(await res.json(), { ready: false, board: false, user: null, round: null, best: {} });
});

test("practice gives ten different questions at the level asked for", async () => {
  for (const level of [0, 1, 2, 3]) {
    const round = (await (await get(`practice?level=${level}`)).json()) as Round;
    assert.equal(round.id, null);
    assert.equal(round.items.length, 10);
    assert.equal(new Set(round.items.map((q) => q.text + q.code)).size, 10);
    if (level) assert.ok(round.items.every((q) => q.level === level));
  }
});

test("practice points at the right answer after shuffling", async () => {
  const { QUESTIONS } = await import("../lib/questions.ts");
  const round = (await (await get("practice?level=0")).json()) as Round;
  for (const item of round.items) {
    const [, , , options, why] = QUESTIONS.find((q) => q[1] === item.text && q[2] === item.code)!;
    assert.equal(item.options[item.right!], options[0]);
    assert.deepEqual([...item.options].sort(), [...options].sort());
    assert.equal(item.why, why);
  }
});

test("bad levels, unknown routes and routes that need setup fail cleanly", async () => {
  for (const level of ["4", "-1", "1.5", "x"]) assert.equal((await get(`practice?level=${level}`)).status, 400, level);
  const nope = await get("nope");
  assert.equal(nope.status, 404);
  assert.equal(nope.headers.get("cache-control"), "no-store");
  assert.deepEqual(await nope.json(), { error: "Not found" });
  assert.equal((await get("practice", { method: "POST" })).status, 404);
  assert.equal((await get("board")).status, 503);
  assert.equal((await get("auth/get-session")).status, 503);
  assert.equal((await get("round", { method: "POST", body: "{}" })).status, 401);
});
