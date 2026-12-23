// Runs the page's real script in a simulated browser against a made-up server, mostly to check what happens when things fail.
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { Window } from "happy-dom";
import { pageHtml, pageScript } from "../bundle.ts";
import type { Item, Round, State } from "../lib/api-types.ts";

const SCRIPT = await pageScript();
const HTML = (await pageHtml()).replace(/<script[^]*?<\/script>|<link[^>]*>/g, "");
const NOTE = "Saved progress isn't available right now, so this round is only practice and won't be saved.";

// How a request can go wrong. "lost" does what was asked, but the reply never arrives. "late" replies when deliver() is called.
type Failure = "offline" | "lost" | "late" | "silent" | "garbled" | 401 | 429 | 500;
type Open = { wait: number; timeOut: () => void };

let visits = 0;
async function visit(options: { user?: boolean; url?: string; fail?: (request: string) => Failure | undefined } = {}) {
  let made = 0;
  const makeRound = (level: number, size: number, retry = false, id: string | null = `round-${++made}`): Round => ({
    id, level, retry,
    items: Array.from({ length: size }, (_, n) => ({ level: level || 1, text: `${id ?? "practice"} question ${n}`, code: "", options: ["A", "B", "C", "D"], picked: null, right: 0, why: "Because." })),
  });
  const hidden = (r: Round): Round => ({ ...r, items: r.items.map((q) => (q.picked === null ? { ...q, right: undefined, why: undefined } : { ...q })) });
  const server = {
    user: options.user ? { name: "ann" } : null,
    round: null as Round | null,
    fail: options.fail ?? ((_request: string): Failure | undefined => undefined),
    log: [] as string[],
    open: [] as Open[], // the time limits of requests so far
    late: [] as (() => void)[],
    answer(n: number, pick: number): Item | null {
      const items = server.round!.items;
      const next = items.findIndex((q) => q.picked === null);
      if (n === next) items[n].picked = pick;
      return items[n].picked === pick ? items[n] : null;
    },
  };
  function reply(request: string, body: any): [number, unknown] {
    const [route, query] = request.split("?");
    const signedOut: [number, unknown] = [401, { error: "Sign in first" }];
    if (route === "GET state") return [200, { ready: true, board: true, user: server.user, round: server.user && server.round && hidden(server.round), best: {} } satisfies State];
    if (route === "GET practice") return [200, makeRound(Number(query.split("=")[1]), 10, false, null)];
    if (route === "GET board") return [200, [{ rank: 1, points: 3, name: "bob", image: null, me: false }]];
    if (route === "POST auth/sign-out") return (server.user = null), [200, { success: true }];
    if (!server.user) return signedOut;
    if (route === "POST auth/delete-user") return (server.user = null), [200, { success: true }];
    if (route === "POST round") {
      const missed = server.round?.items.filter((q) => q.picked !== 0).length;
      server.round = body.retry ? makeRound(server.round!.level, missed!, true) : makeRound(body.level, 10);
      return [200, hidden(server.round)];
    }
    const item = body.round === server.round?.id ? server.answer(body.n, body.pick) : null;
    return item ? [200, { ...item }] : [409, { error: "That question was already answered" }];
  }
  async function fetch(url: string, init: { method: string; body?: string; signal: AbortSignal }): Promise<Response> {
    const request = `${init.method} ${url.slice(5)}`;
    server.log.push(request);
    const failure = server.fail(request);
    if (failure === "offline") throw new TypeError("Failed to fetch");
    if (failure === "silent") return new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason)));
    if (failure === "garbled") return new Response("<h1>Welcome to the hotel wifi</h1>");
    if (failure === 429) return new Response("Too Many Requests", { status: 429 }); // Vercel's firewall, so not in our format
    if (typeof failure === "number") return Response.json({ error: "Something went wrong" }, { status: failure });
    const [status, body] = reply(request, init.body && JSON.parse(init.body));
    if (failure === "lost") throw new TypeError("Failed to fetch");
    if (failure === "late") await new Promise<void>((resolve) => server.late.push(resolve));
    return Response.json(body, { status });
  }

  const window = new Window({ url: options.url ?? "http://localhost:3000/" });
  window.document.write(HTML);
  let tab = "visible";
  Object.defineProperty(window.document, "visibilityState", { get: () => tab });
  mock.restoreAll();
  const errors = mock.method(console, "error", () => {});
  mock.method(AbortSignal, "timeout", (wait: number) => {
    const c = new AbortController();
    server.open.push({ wait, timeOut: () => c.abort(new DOMException("Timed out", "TimeoutError")) });
    return c.signal;
  });
  const { document, location, history } = window;
  Object.assign(globalThis, {
    document, location, history, fetch,
    matchMedia: () => ({ matches: true }),
    ResizeObserver: class { observe() {} },
    addEventListener: window.addEventListener.bind(window),
    scrollTo: () => {},
    requestAnimationFrame: () => 0,
  });

  const settle = async () => {
    for (let n = 0; n < 20; n++) await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(errors.mock.calls.map((c) => c.arguments), [], "the page's script has a bug");
  };
  const $ = (selector: string) => document.querySelector(selector)!;
  const text = (selector: string) => $(selector).textContent;
  const page = {
    server, text,
    hidden: (id: string) => $(id).hasAttribute("hidden"),
    question: () => text("#p"),
    pressed: () => [...document.querySelectorAll('#lv [aria-pressed="true"]')].map((b) => b.textContent).join(),
    message: () => text("#m"),
    note: () => text("#s"),
    async tap(selector: string) {
      assert.ok(document.querySelector(selector), `${selector} isn't on the page`);
      ($(selector) as unknown as { click(): void }).click();
      await settle();
    },
    pick: (n: number) => page.tap(`#o [data-j="${n}"]`),
    async answer(...picks: number[]) {
      for (const n of picks) {
        await page.pick(n);
        await page.tap("#next");
      }
    },
    async comeBack() {
      tab = "hidden";
      document.dispatchEvent(new window.Event("visibilitychange"));
      tab = "visible";
      document.dispatchEvent(new window.Event("visibilitychange"));
      await settle();
    },
    async backOnline() {
      window.dispatchEvent(new window.Event("online"));
      await settle();
    },
    async deliver() {
      server.late.splice(0).forEach((send) => send());
      await settle();
    },
    async timeOut() {
      server.open.splice(0).forEach((r) => r.timeOut());
      await settle();
    },
  };
  // A new address each time, so that every test gets its own copy of the script.
  await import("data:text/javascript," + encodeURIComponent(`${SCRIPT}// visit ${++visits}`));
  await settle();
  return page;
}
const always = (failure: Failure) => () => failure;
const only = (start: string, failure: Failure) => (request: string) => (request.startsWith(start) ? failure : undefined);
// Everything that needs the database fails, and practice doesn't.
const databaseDown = (request: string) => (request.startsWith("GET practice") ? undefined : 500);

test("a signed-out round works from the first question to the retry", async () => {
  const page = await visit();
  assert.equal(page.message(), "");
  await page.answer(0, 1, 0, 0, 0, 0, 0, 0, 0, 2);
  assert.match(page.text("#r"), /8 of 10 landed on main.*Best Mixed round: 8 of 10.*Sign in to save/s);
  await page.tap("#again");
  assert.equal(page.text("#c"), "Question 1 of 2");
  assert.equal(page.question(), "practice question 1");
  assert.equal(page.server.log.some((r) => r.startsWith("POST")), false);
});

test("the page is there before its script runs, with nothing in it that depends on the player", () => {
  assert.match(HTML, /<h1>Git knowledge quiz<\/h1>.*Mixed.*Leaderboard/s);
  assert.match(HTML, /id="in" hidden.*id="me" class="row" hidden/s);
  assert.doesNotMatch(HTML, /<!--app-->|aria-pressed="true">Mixed/);
});

test("after an answer, the next button is ready for the keyboard", async () => {
  const page = await visit({ user: true });
  await page.pick(0);
  assert.equal(document.activeElement?.id, "next");
});

test("text from questions and players is never treated as HTML", async () => {
  const page = await visit({ user: true });
  page.server.round!.items[1].text = "What does `<b>` do in <i>this</i>?";
  page.server.user = { name: "<img src=x>" };
  await page.answer(0);
  await page.comeBack();
  page.server.round!.id = "another";
  await page.comeBack();
  assert.equal(page.question(), "What does <b> do in <i>this</i>?");
  assert.equal(page.text("#p code"), "<b>");
  assert.equal(document.querySelector("#p i, #p b, #who img"), null);
});

test("a signed-in round is saved, and the leaderboard updates at the end", async () => {
  const page = await visit({ user: true });
  await page.answer(0, 1, 0, 0, 0, 0, 0, 0, 0, 0);
  assert.match(page.text("#r"), /9 of 10/);
  assert.equal(page.server.log.filter((r) => r.startsWith("GET board")).length, 2);
  await page.tap("#again");
  assert.equal(page.question(), "round-2 question 0");
});

test("when the database is down, someone signed in can practice and is told why", async () => {
  const page = await visit({ user: true, fail: databaseDown });
  assert.equal(page.question(), "practice question 0");
  assert.equal(page.note(), NOTE);
  assert.equal(page.text("#bs"), "Couldn't load the leaderboard.");
  await page.answer(1, 0, 0, 0, 0, 0, 0, 0, 0, 0);
  assert.equal(page.note(), NOTE, "the reason stays up for the whole round");
  await page.tap("#again");
  assert.equal(page.text("#c"), "Question 1 of 1");
  await page.tap('[data-l="2"]');
  assert.equal(page.text("#t"), "Everyday");
  assert.equal(page.note(), NOTE);
});

test("checking whether saving is back doesn't hold up practice for long", async () => {
  const page = await visit({ user: true, fail: databaseDown });
  page.server.fail = only("GET state", "silent");
  page.server.open.length = 0;
  await page.tap('[data-l="3"]');
  assert.ok(page.server.open[0].wait <= 3000);
  await page.timeOut();
  assert.equal(page.text("#t"), "Deep");
  assert.equal(page.note(), NOTE);
});

test("a practice round played while saving is down doesn't count as the best round", async () => {
  const page = await visit({ user: true });
  page.server.fail = databaseDown;
  await page.tap('[data-l="1"]');
  await page.answer(0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
  assert.match(page.text("#r"), /10 of 10/);
  assert.doesNotMatch(page.text("#r"), /Best/);
});

test("the round that was under way comes back once the database does", async () => {
  const page = await visit({ user: true });
  await page.answer(0, 0);
  page.server.fail = databaseDown;
  await page.tap('[data-l="3"]');
  assert.equal(page.question(), "practice question 0");
  await page.pick(1);
  page.server.fail = () => undefined;
  await page.comeBack();
  assert.equal(page.question(), "practice question 0", "a practice round under way isn't taken away");
  await page.tap('[data-l="3"]');
  assert.equal(page.question(), "round-1 question 2");
  assert.equal(page.message(), "Your saved progress is back, so here's the round you'd started.");
});

test("a retry that can't be saved is still a retry", async () => {
  const page = await visit({ user: true });
  await page.answer(1, 0, 0, 0, 0, 0, 0, 0, 0, 0);
  page.server.fail = databaseDown;
  await page.tap("#again");
  assert.equal(page.text("#c"), "Question 1 of 1");
  assert.equal(page.note(), NOTE);
  await page.pick(0);
  assert.equal(page.text("#v"), "Correct");
});

test("coming back to a tab that couldn't load anything tries again", async () => {
  for (const again of ["comeBack", "backOnline"] as const) {
    const page = await visit({ user: true, fail: always("offline") });
    assert.equal(page.message(), "Can't reach the server. Pick a level to try again.");
    assert.equal(page.text("#bs"), "Couldn't load the leaderboard.");
    page.server.fail = () => undefined;
    await page[again]();
    assert.equal(page.question(), "round-1 question 0");
    assert.equal(page.message(), "");
    assert.match(page.text("#bl"), /bob/);
  }
});

test("picking a level after nothing loaded tries again", async () => {
  const page = await visit({ user: true, fail: always("offline") });
  await page.tap('[data-l="2"]');
  assert.equal(page.message(), "Can't reach the server. Pick a level to try again.");
  page.server.fail = () => undefined;
  await page.tap('[data-l="2"]');
  assert.equal(page.question(), "round-1 question 0", "it finds out that someone is signed in");
  assert.equal(page.text("#t"), "Everyday");
  assert.equal(page.text("#who"), "Signed in as ann");
  assert.match(page.text("#bl"), /bob/);
});

test("the level buttons are there before anything loads, and show which one is on", async () => {
  const page = await visit({ fail: always("offline") });
  assert.equal(page.text("#lv"), "MixedBasicsEverydayDeep");
  assert.equal(page.pressed(), "");
  page.server.fail = () => undefined;
  await page.tap('[data-l="3"]');
  assert.equal(page.pressed(), "Deep");
});

test("coming back to an untouched practice round picks up saved progress", async () => {
  const page = await visit({ user: true, fail: databaseDown });
  page.server.fail = () => undefined;
  await page.comeBack();
  assert.equal(page.question(), "round-1 question 0");
  assert.equal(page.message(), "Your saved progress is back.");
  assert.equal(page.note(), "");
  assert.equal(page.text("#who"), "Signed in as ann");
});

test("a request that gets no reply is given up on, and the buttons work again", async () => {
  const page = await visit({ user: true });
  page.server.fail = only("POST answer", "silent");
  page.server.open.length = 0;
  await page.pick(0);
  assert.equal(page.server.open.length, 1);
  assert.ok(page.server.open[0].wait <= 15_000);
  await page.timeOut();
  assert.equal(page.message(), "The server is taking too long. Try again.");
  page.server.fail = () => undefined;
  await page.pick(0);
  assert.equal(page.text("#v"), "Correct");
  assert.equal(page.message(), "");
});

test("a slow request says it's still trying, and the message goes away when it's done", async (t) => {
  const page = await visit({ user: true });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  page.server.fail = only("POST answer", "late");
  await page.pick(0);
  t.mock.timers.tick(1900);
  assert.equal(page.message(), "", "a normal wait isn't worth a message");
  t.mock.timers.tick(100);
  assert.equal(page.message(), "Still trying…");
  await page.tap("#week");
  assert.equal(page.message(), "Still trying…", "a tap while it's busy leaves it up");
  await page.deliver();
  assert.equal(page.text("#v"), "Correct");
  assert.equal(page.message(), "");

  await page.tap("#next");
  page.server.fail = only("POST answer", "silent");
  await page.pick(0);
  t.mock.timers.tick(2000);
  await page.timeOut();
  assert.equal(page.message(), "The server is taking too long. Try again.");

  page.server.fail = only("POST answer", "offline");
  await page.pick(0);
  t.mock.timers.tick(5000);
  assert.equal(page.message(), "Can't reach the server. Check your connection and try again.", "a quick failure isn't replaced later");
});

test("a message goes away on the next tap", async () => {
  const page = await visit({ user: true });
  await page.pick(0);
  page.server.fail = always("offline");
  await page.tap("#out");
  assert.match(page.message(), /^Can't reach the server/);
  await page.tap("#next");
  assert.equal(page.message(), "");
});

test("checking for other devices doesn't hold up an answer or undo it", async () => {
  const page = await visit({ user: true });
  page.server.fail = only("GET state", "late");
  await page.comeBack();
  await page.pick(0);
  assert.equal(page.text("#v"), "Correct");
  await page.deliver();
  assert.equal(page.text("#v"), "Correct");

  page.server.answer(1, 2);
  await page.comeBack();
  await page.deliver();
  assert.equal(page.question(), "round-1 question 2", "answers from another device do show up");

  page.server.answer(2, 0);
  await page.comeBack();
  await page.tap('[data-l="1"]');
  await page.deliver(); // this still has the round before the new one
  assert.equal(page.question(), "round-2 question 0");
});

test("a reply that isn't from the quiz counts as not reaching it", async () => {
  const page = await visit({ user: true });
  page.server.fail = always("garbled");
  await page.pick(0);
  assert.equal(page.message(), "Can't reach the server. Check your connection and try again.");
});

test("someone who is rate limited is told to wait, and can carry on afterwards", async () => {
  const wait = "Too many requests. Wait a few minutes and try again.";
  const page = await visit({ user: true });
  page.server.fail = always(429);
  await page.pick(0);
  assert.equal(page.message(), wait);
  await page.tap('[data-l="1"]');
  assert.equal(page.message(), wait);
  assert.equal(page.note(), "", "practice would be blocked too, so it isn't offered");
  page.server.fail = () => undefined;
  await page.pick(0);
  assert.equal(page.text("#v"), "Correct");

  const refreshed = await visit({ user: true, fail: always(429) });
  assert.equal(refreshed.message(), wait);
  refreshed.server.fail = () => undefined;
  await refreshed.tap('[data-l="1"]');
  assert.equal(refreshed.question(), "round-1 question 0");
});

test("an answer whose reply was lost can be sent again", async () => {
  const page = await visit({ user: true });
  page.server.fail = only("POST answer", "lost");
  await page.pick(1);
  assert.equal(page.message(), "Can't reach the server. Check your connection and try again.");
  page.server.fail = () => undefined;
  await page.pick(1);
  assert.equal(page.text("#v"), "Not quite");
  assert.equal(page.message(), "");
});

test("a different answer after a lost reply isn't blamed on another device", async () => {
  const page = await visit({ user: true });
  page.server.fail = only("POST answer", "lost");
  await page.pick(1);
  page.server.fail = () => undefined;
  await page.pick(0);
  assert.equal(page.message(), "Your earlier answer was saved after all, so that's the one that counts.");
  assert.equal(page.question(), "round-1 question 0", "it shows how that question went");
  assert.equal(page.text("#v"), "Not quite");
  await page.tap("#next");
  assert.equal(page.question(), "round-1 question 1");
});

test("an answer from another device is still explained as one", async () => {
  const page = await visit({ user: true });
  page.server.answer(0, 2);
  await page.pick(0);
  assert.equal(page.message(), "You answered that one in another tab or on another device, so here's where you are now.");
  assert.equal(page.question(), "round-1 question 1");

  page.server.fail = only("POST answer", "offline"); // this one never arrives, and then another device answers
  await page.pick(0);
  page.server.fail = () => undefined;
  page.server.answer(1, 3);
  await page.pick(1);
  assert.match(page.message(), /^You answered that one in another tab/);
});

test("an answer to a round that was replaced says so", async () => {
  const page = await visit({ user: true });
  page.server.round = { ...page.server.round!, id: "newer" };
  await page.pick(0);
  assert.equal(page.message(), "That round has ended, so here's where you are now.");
});

test("there's a message even when reloading the progress fails too", async () => {
  const page = await visit({ user: true });
  page.server.answer(0, 2);
  page.server.fail = only("GET", "offline");
  await page.pick(0);
  assert.equal(page.message(), "That question was already answered, but your progress didn't load. Try again.");
  page.server.fail = () => undefined;
  await page.pick(0);
  assert.equal(page.question(), "round-1 question 1");

  page.server.fail = (request) => (request.startsWith("POST") ? 401 : "offline");
  await page.pick(0);
  assert.equal(page.message(), "You've been signed out. Sign in to pick up where you left off.");
  assert.equal(page.hidden("#in"), false);
  assert.equal(page.hidden("#me"), true);
});

test("signing out is confirmed even when nothing else loads", async () => {
  const page = await visit({ user: true });
  page.server.fail = only("GET", "offline");
  await page.tap("#out");
  assert.equal(page.message(), "You're signed out.");
  assert.equal(page.hidden("#me"), true);
  page.server.fail = () => undefined;
  await page.tap('[data-l="1"]');
  assert.equal(page.question(), "practice question 0");
});

test("deleting an account never reports the wrong result", async () => {
  const page = await visit({ user: true });
  const remove = async () => {
    if (page.text("#del") === "Delete my account") await page.tap("#del");
    await page.tap("#del");
  };
  page.server.fail = only("POST auth/delete-user", "offline");
  await remove();
  assert.equal(page.message(), "Can't reach the server. Check your connection and try again.");
  page.server.fail = only("POST auth/delete-user", "lost");
  await remove();
  page.server.fail = () => undefined;
  await remove();
  assert.equal(page.message(), "You're signed out, most likely because your first try did delete your account.");
  assert.equal(page.hidden("#me"), true);

  const other = await visit({ user: true });
  other.server.fail = only("GET", "offline");
  await other.tap("#del");
  await other.tap("#del");
  assert.equal(other.message(), "Your account and scores are deleted.");

  const expired = await visit({ user: true });
  expired.server.user = null;
  await expired.tap("#del");
  await expired.tap("#del");
  assert.equal(expired.message(), "You've been signed out. Sign in to pick up where you left off.");
});

test("a failed GitHub sign-in is explained", async () => {
  const page = await visit({ url: "http://localhost:3000/?error=access_denied" });
  assert.equal(page.message(), "GitHub sign-in didn't finish. Try again.");
});
