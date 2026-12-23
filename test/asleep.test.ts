// A signed-out visit must not wake the database, even on the first request after a cold start. Neon Free limits how long
// it can be awake each month. The database here is only a port that counts connections, so this runs anywhere.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type AddressInfo } from "node:net";
import { after, before, test } from "node:test";

let connections = 0;
const database = createServer((socket) => {
  connections++;
  socket.destroy();
});
let get: (path: string, cookie?: string) => Promise<Response>;

before(async () => {
  await once(database.listen(0, "127.0.0.1"), "listening");
  const { port } = database.address() as AddressInfo;
  for (const k of ["VERCEL_ENV", "BETTER_AUTH_URL"]) delete process.env[k];
  Object.assign(process.env, {
    DATABASE_URL: `postgres://x:x@127.0.0.1:${port}/x`,
    VERCEL_PROJECT_PRODUCTION_URL: "quiz.example", // https, so cookies are named as in production
    BETTER_AUTH_SECRET: "only-for-tests-0123456789-0123456789",
    GITHUB_CLIENT_ID: "test",
    GITHUB_CLIENT_SECRET: "test",
  });
  const { default: api } = await import("../api/index.ts");
  get = async (path, cookie = "") => api.fetch(new Request(`https://quiz.example/api/${path}`, { headers: { cookie } }));
});
after(() => database.close());

test("the first signed-out visit doesn't connect to the database", async () => {
  const res = await get("state", "theme=dark");
  assert.equal(res.status, 200);
  assert.equal(((await res.json()) as { ready: boolean }).ready, true);
  assert.equal(connections, 0);
});

test("a visit with a session cookie does", async (t) => {
  t.mock.method(console, "error", () => {}); // it fails, because there's no real database
  await get("state", "__Secure-better-auth.session_token=x.y");
  assert.ok(connections > 0);
});
