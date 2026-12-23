// The page's script. The build turns it into public/page.js, and dev.ts does the same on each load.
import type { BoardRow, Item, Round, State } from "../lib/api-types.ts";

const $ = (id: string) => document.getElementById(id)!;
const levels = [...$("lv").children] as HTMLButtonElement[];
const levelName = (n: number) => levels[n].textContent;
const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const esc = (s: unknown) => String(s).replace(/[&<>"]/g, (c) => ENTITIES[c]);
const fmt = (s: unknown) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>");
const calm = matchMedia("(prefers-reduced-motion:reduce)").matches;

let user: State["user"] = null;
let ready = false;
let hasBoard = true;
let best: State["best"] = {};
let round: Round | null = null; // items[n].picked is null until answered
let i = 0; // the question on screen
let busy = false;
let level = 0;
let span = "week";
let stopgap = false; // practicing only because saved progress can't be reached
let lost: { id: string; n: number; picks: number[] } | null = null; // answers that were sent, but may not have been saved

// status is 0 if no proper reply came back.
class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}
// The server gives up on the database after about 10 seconds, so its own error normally gets here first.
async function api<T>(path: string, method = "GET", body?: unknown, wait = 15_000): Promise<T> {
  const signal = AbortSignal.timeout(wait);
  let res: Response | undefined;
  let data;
  try {
    res = await fetch("/api/" + path, {
      method,
      headers: body ? { "content-type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });
    data = await res.json();
  } catch {
    if (signal.aborted) throw new ApiError("The server is taking too long", 504);
    if (!res || res.ok) throw new ApiError("Can't reach the server", 0);
  }
  if (!res.ok) throw new ApiError(data?.error || "Something went wrong", res.status);
  return data;
}
const statusOf = (e: unknown) => (e instanceof ApiError ? e.status : -1);
// The server is there but in trouble, most likely with the database. Practice doesn't need the database.
const struggling = (e: unknown) => statusOf(e) >= 500;
// The request may have worked even though it looks like it failed.
const unclear = (e: unknown) => statusOf(e) === 0 || struggling(e);

const STOPGAP = "Saved progress isn't available right now, so this round is only practice and won't be saved.";
// Screen readers read these out when they change, so nothing is set twice.
const put = (id: string, text: string) => {
  if ($(id).textContent !== text) $(id).textContent = text;
};
const say = (text: string) => put("m", text); // in the bar at the bottom of the window, until the next tap
const setStopgap = (on: boolean) => {
  stopgap = on;
  put("s", on ? STOPGAP : "");
};
const WAITING = "Still trying…";
// Runs one request at a time, says so if it's slow, and explains a failure in the page.
async function run(fn: () => Promise<void>): Promise<void> {
  if (busy) return;
  busy = true;
  say("");
  const slow = setTimeout(say, 2000, WAITING);
  try {
    await fn();
  } catch (e) {
    say(await explain(e));
  } finally {
    clearTimeout(slow);
    if ($("m").textContent === WAITING) say("");
    busy = false;
  }
}
// Must never throw, or the page would stay silent about the failure.
async function explain(e: unknown): Promise<string> {
  const status = statusOf(e);
  if (status === 401) {
    await leave();
    return "You've been signed out. Sign in to pick up where you left off.";
  }
  if (status === 409) return catchUp();
  if (status === 429) return "Too many requests. Wait a few minutes and try again."; // from Vercel's firewall, not our API
  if (status < 0) console.error(e);
  const what = status < 0 ? "Something went wrong" : (e as ApiError).message;
  if (!round) return what + ". Pick a level to try again."; // there's nothing else on the page yet
  return what + (status ? ". Try again." : ". Check your connection and try again.");
}
// The server says the question on screen was already answered.
async function catchUp(): Promise<string> {
  const id = round?.id;
  try {
    await enter(await api<State>("state"));
  } catch {
    return "That question was already answered, but your progress didn't load. Try again.";
  }
  board();
  if (round!.id !== id) return "That round has ended, so here's where you are now.";
  if (i < answered(round!)) return "Your earlier answer was saved after all, so that's the one that counts.";
  return "You answered that one in another tab or on another device, so here's where you are now.";
}

const right = (q: Item) => q.picked !== null && q.picked === q.right;
const answered = (r: Round) => r.items.filter((q) => q.picked !== null).length;
const practice = () => api<Round>("practice?level=" + level);
const newRound = (retry?: true) => api<Round>("round", "POST", { level, retry });

function open(r: Round, unsaved = false): void {
  round = r;
  level = r.level;
  setStopgap(unsaved);
  i = answered(r);
  // If an answer was saved but its reply got lost, go back to that question to show how it went.
  if (lost && lost.id === r.id && i > lost.n && lost.picks.includes(r.items[lost.n].picked!)) i = lost.n;
  lost = null;
  show();
}
function header(): void {
  $("in").hidden = !!user || !ready;
  $("me").hidden = !user;
  $("who").textContent = user ? "Signed in as " + user.name : "";
}
function take(s: State): void {
  user = s.user;
  ready = s.ready;
  hasBoard = s.board;
  best = s.best;
  header();
}
async function enter(s: State): Promise<void> {
  take(s);
  if (s.round) open(s.round);
  else if (user) await begin();
  else if (!round || round.id) open(await practice());
  else setStopgap(false);
}
async function load(): Promise<void> {
  let s: State;
  try {
    s = await api<State>("state");
  } catch (e) {
    if (!struggling(e)) throw e;
    if (!round || round.id) open(await practice(), true);
    return;
  }
  await enter(s);
}
async function begin(): Promise<void> {
  try {
    open(await newRound());
  } catch (e) {
    if (!struggling(e)) throw e;
    open(await practice(), true);
  }
}
async function fresh(): Promise<void> {
  if (!round) return firstLoad(); // it failed before, so it isn't known yet whether anyone is signed in
  if (stopgap) {
    // Is saved progress back? This doesn't wait long, so that practice stays quick while it isn't.
    const s = await api<State>("state", "GET", undefined, 3000).catch((e) => {
      if (struggling(e)) return null;
      throw e;
    });
    if (!s) return open(await practice(), true);
    take(s);
    board();
    if (s.round && answered(s.round) < s.round.items.length) {
      open(s.round);
      return say("Your saved progress is back, so here's the round you'd started.");
    }
  }
  if (user) await begin();
  else open(await practice());
}
async function again(): Promise<void> {
  const r = round!;
  if (r.id) {
    try {
      return open(await newRound(true));
    } catch (e) {
      if (!struggling(e)) throw e;
    }
  }
  const missed = r.items.filter((q) => !right(q));
  open({ ...r, id: null, retry: true, items: missed.map((q) => ({ ...q, picked: null })) }, stopgap || !!r.id);
}
async function answer(pick: number): Promise<void> {
  const q = round?.items[i];
  if (!round || !q || q.picked !== null) return;
  const r = round;
  await run(async () => {
    if (r.id) {
      try {
        r.items[i] = await api<Item>("answer", "POST", { round: r.id, n: i, pick });
      } catch (e) {
        if (unclear(e)) lost = { id: r.id, n: i, picks: [...(lost?.picks ?? []), pick] };
        throw e;
      }
      lost = null;
    } else q.picked = pick;
    const finished = answered(r) === r.items.length;
    if (finished && !r.retry && !stopgap) best[level] = Math.max(best[level] || 0, r.items.filter(right).length);
    show();
    $("next").focus({ preventScroll: true });
    $("w").scrollIntoView({ block: "nearest", behavior: calm ? "auto" : "smooth" });
    if (r.id && finished) board();
  });
}

// The commit graph: right answers stay on main, and wrong ones branch off.
function draw(): void {
  const svg = $("g");
  const width = svg.clientWidth;
  if (!width || !round) return;
  const items = round.items;
  const n = items.length;
  const k = answered(round);
  const x = (j: number) => 16 + ((width - 32) * (j + 1)) / n;
  const ok = (j: number) => right(items[j]);
  const MAIN = 42;
  const BRANCH = 90;
  const head = x(Math.min(i, n - 1));
  let lines = `<path d="M16 ${MAIN}H${width - 16}" stroke="#1d0a05" stroke-opacity=".35" stroke-width="2" stroke-dasharray="3 5"/><path d="M16 ${MAIN}H${head}" stroke="#fff" stroke-width="6" stroke-linecap="round"/>`;
  let dots = "";
  for (let j = 0; j < n; j++) {
    const at = x(j);
    const before = x(j - 1);
    const next = x(j + 1);
    if (j < k && !ok(j)) {
      const m = (before + at) / 2;
      const c = (at + next) / 2;
      const from = j && !ok(j - 1) ? `M${before} ${BRANCH}H${at}` : `M${before} ${MAIN}C${m} ${MAIN} ${m} ${BRANCH} ${at} ${BRANCH}`;
      lines += `<path fill="none" stroke="#1d0a05" stroke-width="5" d="${from}"/>`;
      if (j + 1 < n && j + 1 <= i && (j + 1 >= k || ok(j + 1))) {
        lines += `<path fill="none" stroke="#1d0a05" stroke-width="5" d="M${at} ${BRANCH}C${c} ${BRANCH} ${c} ${MAIN} ${next} ${MAIN}"/>`;
      }
      dots += `<circle cx="${at}" cy="${BRANCH}" r="9" fill="#1d0a05"/><path d="M${at - 3} ${BRANCH - 3}l6 6m0-6l-6 6" stroke="#fff" stroke-width="2"/>`;
    } else if (j < k) dots += `<circle cx="${at}" cy="${MAIN}" r="9" fill="#fff" stroke="#1d0a05" stroke-width="3"/>`;
    else if (j === i) dots += `<circle cx="${at}" cy="${MAIN}" r="9" fill="#f4623f" stroke="#1d0a05" stroke-width="3"/>`;
    else dots += `<circle cx="${at}" cy="${MAIN}" r="4" fill="#1d0a05" fill-opacity=".5"/>`;
  }
  const bad = k - items.filter(right).length;
  dots += `<circle cx="16" cy="${MAIN}" r="6" fill="#fff"/><text x="8" y="20">main</text>`;
  if (head > 80) dots += `<text x="${Math.min(head, width - 22)}" y="20" text-anchor="middle">HEAD</text>`;
  svg.innerHTML = lines + dots + `<text x="8" y="122">${k - bad} on main, ${bad} branched off</text>`;
}

function show(): void {
  if (!round) return;
  levels.forEach((b, j) => b.setAttribute("aria-pressed", String(j === level)));
  const n = round.items.length;
  const finished = i >= n;
  $("q").hidden = finished;
  $("r").hidden = !finished;
  if (finished) results(round);
  else question(round.items[i], n);
  draw();
}
function question(q: Item, n: number): void {
  const done = q.picked !== null;
  $("c").textContent = `Question ${i + 1} of ${n}`;
  $("t").textContent = levelName(q.level);
  $("p").innerHTML = fmt(q.text);
  $("k").hidden = !q.code;
  $("k").textContent = q.code;
  const mark = (j: number) => (!done ? "" : j === q.right ? "y" : j === q.picked ? "x" : "");
  $("o").innerHTML = q.options.map((o, j) => `<button data-j="${j}" ${done ? "disabled" : ""} class="${mark(j)}">${fmt(o)}</button>`).join("");
  $("w").hidden = !done;
  if (done) {
    $("v").textContent = right(q) ? "Correct" : "Not quite";
    $("v").style.color = right(q) ? "var(--go)" : "var(--no)";
    $("e").innerHTML = fmt(q.why);
    $("next").textContent = i === n - 1 ? "See results" : "Next question";
  }
}
function results(r: Round): void {
  const n = r.items.length;
  const missed = r.items.filter((q) => !right(q));
  const score = n - missed.length;
  let note = "";
  if (r.retry) note = missed.length ? "A few are still loose. Go again?" : "All your misses are merged back in.";
  else if (score === n) note = "Clean history. Not a single stray branch.";
  if (best[level] != null) note += ` Best ${levelName(level)} round: ${best[level]} of 10.`;
  if (!user && ready) note += " Sign in to save your progress and join the leaderboard.";
  const review = missed.map((q) => {
    const code = q.code ? ` <code>${esc(q.code)}</code>` : "";
    return `<li>${fmt(q.text)}${code}<p class="a">${fmt(q.options[q.right!])}</p><p>${fmt(q.why)}</p></li>`;
  });
  const retry = `<button class="big alt" id="again">Retry the ${missed.length} you missed</button><h3>What you missed</h3><ul>${review.join("")}</ul>`;
  $("r").innerHTML = `<h2>${score} of ${n} landed on main</h2><p>${note}</p>
  <button class="big" id="new">New round</button>${missed.length ? retry : ""}`;
}

async function board(): Promise<void> {
  const want = span;
  $("week").setAttribute("aria-pressed", String(want === "week"));
  $("all").setAttribute("aria-pressed", String(want === "all"));
  if (!hasBoard) {
    $("bs").textContent = "The leaderboard isn't set up yet.";
    return;
  }
  try {
    const rows = await api<BoardRow[]>("board?span=" + want);
    if (want !== span) return;
    $("bl").innerHTML = rows.map((r) => {
      const picture = /^https:\/\//.test(r.image || "") ? `<img src="${esc(r.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : "<i></i>";
      return `<li class="${r.me ? "me" : ""}"><b>${+r.rank}</b>${picture}<span>${esc(r.name)}${r.me ? " (you)" : ""}</span><b>${+r.points}</b></li>`;
    }).join("");
    $("bs").textContent = rows.length ? "" : "No scores yet. The first one is yours to take.";
  } catch {
    if (want !== span) return;
    $("bl").innerHTML = "";
    $("bs").textContent = "Couldn't load the leaderboard.";
  }
}

async function signIn(): Promise<void> {
  // A full address, because a failed sign-in on a preview comes back by way of production.
  const errorCallbackURL = location.origin + "/";
  const { url } = await api<{ url: string }>("auth/sign-in/social", "POST", { provider: "github", callbackURL: "/", errorCallbackURL });
  location.href = url;
}
// For someone who is no longer signed in, whether or not the rest of the page can be updated.
async function leave(): Promise<void> {
  user = null;
  header();
  await load().catch(() => {});
  board();
}
async function signOut(): Promise<void> {
  await api("auth/sign-out", "POST", {});
  await leave();
  say("You're signed out.");
  toTop();
}
let sure = false; // the delete button has been tapped once
let maybeDeleted = false; // a delete was sent, but may not have worked
function resetDelete(): void {
  sure = false;
  $("del").textContent = "Delete my account";
}
async function deleteAccount(): Promise<void> {
  let done = "Your account and scores are deleted.";
  try {
    await api("auth/delete-user", "POST", {});
  } catch (e) {
    if (unclear(e)) maybeDeleted = true;
    if (!maybeDeleted || statusOf(e) !== 401) throw e;
    done = "You're signed out, most likely because your first try did delete your account.";
  }
  maybeDeleted = false;
  await api("auth/sign-out", "POST", {}).catch(() => {}); // clears the cookie, in case the reply that would have was lost
  await leave();
  resetDelete();
  say(done);
  toTop();
}
async function changeLevel(to: number): Promise<void> {
  const was = level;
  level = to;
  try {
    await fresh();
  } catch (e) {
    level = was;
    throw e;
  }
}

const toTop = () => scrollTo(0, 0);
document.addEventListener("click", (e) => {
  const b = (e.target as Element).closest("button");
  if (!b) return;
  if (!busy) say("");
  if (b.id !== "del" && sure) resetDelete();
  if (b.dataset.l) run(() => changeLevel(+b.dataset.l!));
  else if (b.dataset.j) answer(+b.dataset.j);
  else if (b.id === "next") {
    if (!busy) {
      i++;
      show();
      toTop();
    }
  } else if (b.id === "new") run(async () => { await fresh(); toTop(); });
  else if (b.id === "again") run(async () => { await again(); toTop(); });
  else if (b.id === "week" || b.id === "all") {
    span = b.id;
    board();
  } else if (b.id === "in") run(signIn);
  else if (b.id === "out") run(signOut);
  else if (b.id === "del") {
    if (sure) run(deleteAccount);
    else {
      sure = true;
      b.textContent = "Tap again to delete everything";
    }
  }
});
addEventListener("keydown", (e) => {
  if (/^[1-4]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) answer(+e.key - 1);
});
async function firstLoad(): Promise<void> {
  try {
    await load();
  } finally {
    board();
  }
}
const start = () => run(firstLoad);
// Coming back to the tab, or back online, picks up answers given on another device and anything that didn't load before.
// It happens in the background, so it doesn't hold up an answer, and what it finds is dropped if the player got there first.
async function checkIn(): Promise<void> {
  if (document.visibilityState !== "visible" || busy) return;
  if (!round) return start();
  const r = round;
  const k = answered(r);
  if (stopgap ? k : !r.id) return;
  const s = await api<State>("state").catch(() => null);
  if (!s || busy || round !== r || answered(r) !== k) return;
  if (stopgap) {
    return run(async () => {
      await enter(s);
      board();
      if (user && !stopgap) say("Your saved progress is back.");
    });
  }
  if (s.user && s.round && (s.round.id !== r.id || answered(s.round) !== k)) {
    best = s.best;
    open(s.round);
  }
}
document.addEventListener("visibilitychange", checkIn);
addEventListener("online", checkIn);
new ResizeObserver(draw).observe($("g"));

const failed = new URLSearchParams(location.search).has("error");
if (failed) history.replaceState(null, "", "/");
start().then(() => {
  if (failed && round) say("GitHub sign-in didn't finish. Try again.");
});
