// A database that stops responding must lead to an error, not a request that never ends. The database here is only a port
// that goes quiet, and the clock is simulated, so this is quick and runs anywhere.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { after, before, mock, test } from "node:test";

const secret = "only-for-tests-0123456789-0123456789";
const cookie = `better-auth.session_token=${encodeURIComponent(`x.${createHmac("sha256", secret).update("x").digest("base64")}`)}`;
const LOGGED_IN = Buffer.from([82, 0, 0, 0, 8, 0, 0, 0, 0, 90, 0, 0, 0, 5, 73]); // Postgres for "welcome, ready for a query"

let letIn = false;
let hangUp = false;
const sockets = new Set<Socket>();
const database = createServer((socket) => {
  sockets.add(socket);
  socket.on("error", () => {});
  socket.resume(); // otherwise it wouldn't notice the other end closing
  if (letIn) {
    socket.once("data", () => {
      socket.write(LOGGED_IN);
      if (hangUp) socket.once("data", () => socket.destroy());
    });
  }
});
let visit: () => Promise<Response>;

before(async () => {
  await once(database.listen(0, "127.0.0.1"), "listening");
  const { port } = database.address() as AddressInfo;
  delete process.env.VERCEL_ENV;
  Object.assign(process.env, { DATABASE_URL: `postgres://x:x@127.0.0.1:${port}/x`, BETTER_AUTH_URL: "http://localhost:3000", BETTER_AUTH_SECRET: secret });
  const { default: api } = await import("../api/index.ts");
  await (await import("../lib/auth.ts")).auth!.$context; // so that setup time isn't counted
  visit = async () => api.fetch(new Request("http://localhost:3000/api/state", { headers: { cookie } }));
  mock.method(console, "error", () => {}); // the API logs each failure
});
after(() => {
  sockets.forEach((s) => s.destroy());
  database.close();
});

// Moves the simulated clock on a second at a time, with a short real pause so that the network can keep up.
async function secondsUntilDone(request: Promise<Response>, pause: (ms: number) => Promise<void>): Promise<number> {
  let done = false;
  request.finally(() => (done = true));
  for (let s = 0; s < 60; s++) {
    await pause(10);
    if (done) return s;
    mock.timers.tick(1000);
  }
  return Infinity;
}

for (const [name, accepts] of [["never lets anyone in", false], ["never answers a question", true]] as const) {
  test(`a database that ${name} gives an error within 10 seconds`, async () => {
    letIn = accepts;
    const { setTimeout: real } = globalThis;
    const pause = (ms: number) => new Promise<void>((resolve) => real(resolve, ms));
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const request = visit();
      const seconds = await secondsUntilDone(request, pause);
      assert.ok(seconds > 1 && seconds <= 10, `took ${seconds} seconds`);
      assert.equal((await request).status, 500);
      await pause(100);
      assert.ok([...sockets].every((s) => s.closed), "a stuck connection must not be kept for the next request");
    } finally {
      mock.timers.reset();
    }
  });
}

// An unhandled connection error would end the process, along with every other request it's working on. That fails this test.
test("a database that hangs up in the middle of a question gives an error", async () => {
  letIn = hangUp = true;
  assert.equal((await visit()).status, 500);
});
