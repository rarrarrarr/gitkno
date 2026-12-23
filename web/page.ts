// The page's script. The build turns it into public/page.js, and dev.ts does the same on each load.
import type { BoardRow, Item, Round, State } from "../lib/api-types.ts";

const LEVELS = ["Mixed", "Basics", "Everyday", "Deep"];
const $ = (id: string) => document.getElementById(id)!;
const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const esc = (s: unknown) => String(s).replace(/[&<>"]/g, (c) => ENTITIES[c]);
const fmt = (s: unknown) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>");
const calm = matchMedia("(prefers-reduced-motion:reduce)").matches;

let user: State["user"] = null;
let ready = false;
let hasBoard = false;
let best: State["best"] = {};
let round: Round | null = null; // items[n].picked is null until answered
let i = 0; // the question on screen
let busy = false;
let level = 0;
let span = "week";

class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}
async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch("/api/" + path, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error || "Something went wrong", res.status);
  return data;
}

const say = (text: string) => {
  $("s").textContent = text;
};
// Runs one request at a time and explains a failure in the page.
async function run(fn: () => Promise<void>): Promise<void> {
  if (busy) return;
  busy = true;
  say("");
  try {
    await fn();
  } catch (e) {
    const status = e instanceof ApiError ? e.status : 0;
    if (status === 409) {
      await load();
      say("You answered that one on another device, so here's where you are now.");
    } else if (status === 401) {
      user = null;
      await load();
      say("You've been signed out. Sign in to pick up where you left off.");
    } else {
      say(status ? (e as ApiError).message + ". Try again." : "Can't reach the server. Check your connection and try again.");
    }
  } finally {
    busy = false;
  }
}

const right = (q: Item) => q.picked !== null && q.picked === q.right;
const answered = (r: Round) => r.items.filter((q) => q.picked !== null).length;
const practice = () => api<Round>("practice?level=" + level);
const newRound = (retry?: true) => api<Round>("round", "POST", { level, retry });

function open(r: Round): void {
  round = r;
  level = r.level;
  i = answered(r);
  show();
}
async function load(): Promise<void> {
  const s = await api<State>("state");
  user = s.user;
  ready = s.ready;
  hasBoard = s.board;
  best = s.best;
  $("in").hidden = !!user || !ready;
  $("me").hidden = !user;
  $("who").textContent = user ? "Signed in as " + user.name : "";
  if (s.round) open(s.round);
  else if (user) open(await newRound());
  else if (!round || round.id) open(await practice());
}
const fresh = async () => open(user ? await newRound() : await practice());
async function again(): Promise<void> {
  if (user) return open(await newRound(true));
  const missed = round!.items.filter((q) => !right(q));
  open({ ...round!, retry: true, items: missed.map((q) => ({ ...q, picked: null })) });
}
async function answer(pick: number): Promise<void> {
  const q = round?.items[i];
  if (!round || !q || q.picked !== null) return;
  const r = round;
  await run(async () => {
    if (r.id) r.items[i] = await api<Item>("answer", "POST", { round: r.id, n: i, pick });
    else q.picked = pick;
    const finished = answered(r) === r.items.length;
    if (finished && !r.retry) best[level] = Math.max(best[level] || 0, r.items.filter(right).length);
    show();
    $("next").focus({ preventScroll: true });
    $("w").scrollIntoView({ block: "nearest", behavior: calm ? "auto" : "smooth" });
    if (user && finished) board();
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
  $("lv").innerHTML = LEVELS.map((name, j) => `<button data-l="${j}" aria-pressed="${j === level}">${name}</button>`).join("");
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
  $("t").textContent = LEVELS[q.level];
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
  if (best[level] != null) note += ` Best ${LEVELS[level]} round: ${best[level]} of 10.`;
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
    $("bs").textContent = "Couldn't load the leaderboard.";
  }
}

async function signIn(): Promise<void> {
  const { url } = await api<{ url: string }>("auth/sign-in/social", "POST", { provider: "github", callbackURL: "/", errorCallbackURL: "/" });
  location.href = url;
}
async function signOut(): Promise<void> {
  await api("auth/sign-out", "POST", {});
  round = null;
  await load();
  board();
  toTop();
}
let sure = false; // the delete button has been tapped once
async function deleteAccount(): Promise<void> {
  await api("me", "DELETE");
  await api("auth/sign-out", "POST", {}).catch(() => {});
  round = null;
  await load();
  await board();
  sure = false;
  $("del").textContent = "Delete my account";
  say("Your account and scores are deleted.");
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
  if (b.id !== "del" && sure) {
    sure = false;
    $("del").textContent = "Delete my account";
  }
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
// Coming back to the tab picks up answers given on another device.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || !user || busy) return;
  run(async () => {
    const s = await api<State>("state");
    if (s.user && s.round && (s.round.id !== round!.id || answered(s.round) !== answered(round!))) {
      best = s.best;
      open(s.round);
    }
  });
});
new ResizeObserver(draw).observe($("g"));

const failed = new URLSearchParams(location.search).has("error");
if (failed) history.replaceState(null, "", "/");
run(async () => { await load(); board(); }).then(() => {
  if (failed) say("GitHub sign-in didn't finish. Try again.");
});
