// Everything the page knows and does. view.tsx draws it, and page.tsx connects the two.
import type { BoardRow, Item, Round, State } from "../lib/api-types.ts";
import * as api from "./api.ts";
import { ApiError, type Span } from "./api.ts";

const statusOf = (e: unknown) => (e instanceof ApiError ? e.status : -1);
// The server is there but in trouble, most likely with the database. Practice doesn't need the database.
const struggling = (e: unknown) => statusOf(e) >= 500;
// The request may have worked even though it looks like it failed.
const unclear = (e: unknown) => statusOf(e) === 0 || struggling(e);

export const isRight = (q: Item) => q.picked !== null && q.picked === q.right;
export const answered = (r: Round) => r.items.filter((q) => q.picked !== null).length;

const WAITING = "Still trying…";

export class Quiz {
  user: State["user"] = null;
  ready = false; // people can sign in
  best: State["best"] = {};
  round: Round | null = null; // items[n].picked is null until answered
  at = 0; // the question on screen
  span: Span = "week";
  rows: BoardRow[] = [];
  boardNote = "";
  message = ""; // in the bar at the bottom of the window, until the next tap
  stopgap = false; // practicing only because saved progress can't be reached
  sure = false; // the delete button has been tapped once
  reveals = 0; // goes up each time an answer is given here, so that the view can move to the explanation

  // Called after every change. page.tsx redraws the page.
  changed: () => void = () => {};

  #hasBoard = true;
  #level = 0; // for the next round
  #busy = false;
  #lost: { id: string; n: number; picks: number[] } | null = null; // answers that were sent, but may not have been saved
  #maybeDeleted = false; // a delete was sent, but may not have worked

  say(text: string): void {
    this.message = text;
    this.changed();
  }
  // The second time is for when the page is still gliding down to an explanation, because browsers finish a bit of that first.
  // If there has been another answer by then, the page is on its way to that explanation instead.
  #toTop(): void {
    const { reveals } = this;
    scrollTo(0, 0);
    requestAnimationFrame(() => {
      if (this.reveals === reveals) scrollTo(0, 0);
    });
  }
  // Runs one request at a time, says so if it's slow, and explains a failure in the page.
  async #run(fn: () => Promise<void>): Promise<void> {
    if (this.#busy) return;
    this.#busy = true;
    this.say("");
    const slow = setTimeout(() => this.say(WAITING), 2000);
    try {
      await fn();
    } catch (e) {
      this.say(await this.#explain(e));
    } finally {
      clearTimeout(slow);
      if (this.message === WAITING) this.say("");
      this.#busy = false;
    }
  }
  // Must never throw, or the page would stay silent about the failure.
  async #explain(e: unknown): Promise<string> {
    const status = statusOf(e);
    if (status === 401) {
      await this.#leave();
      return "You've been signed out. Sign in to pick up where you left off.";
    }
    if (status === 409) return this.#catchUp();
    if (status === 429) return "Too many requests. Wait a few minutes and try again."; // from Vercel's firewall, not our API
    if (status < 0) console.error(e);
    const what = status < 0 ? "Something went wrong" : (e as ApiError).message;
    if (!this.round) return what + ". Pick a level to try again."; // there's nothing else on the page yet
    return what + (status ? ". Try again." : ". Check your connection and try again.");
  }
  // The server says the question on screen was already answered.
  async #catchUp(): Promise<string> {
    const id = this.round?.id;
    try {
      await this.#enter(await api.getState());
    } catch {
      return "That question was already answered, but your progress didn't load. Try again.";
    }
    this.#loadBoard();
    if (this.round!.id !== id) return "That round has ended, so here's where you are now.";
    if (this.at < answered(this.round!)) return "Your earlier answer was saved after all, so that's the one that counts.";
    return "You answered that one in another tab or on another device, so here's where you are now.";
  }

  #open(r: Round, stopgap = false): void {
    this.round = r;
    this.#level = r.level;
    this.stopgap = stopgap;
    this.at = answered(r);
    // If an answer was saved but its reply got lost, go back to that question to show how it went.
    const lost = this.#lost;
    if (lost && lost.id === r.id && this.at > lost.n && lost.picks.includes(r.items[lost.n].picked!)) this.at = lost.n;
    this.#lost = null;
    this.changed();
  }
  #take(s: State): void {
    this.user = s.user;
    this.ready = s.ready;
    this.#hasBoard = s.board;
    this.best = s.best;
    this.changed();
  }
  async #enter(s: State): Promise<void> {
    this.#take(s);
    if (s.round) this.#open(s.round);
    else if (this.user) await this.#begin();
    else if (!this.round || this.round.id) await this.#practice();
    else {
      this.stopgap = false;
      this.changed();
    }
  }
  async #practice(stopgap = false): Promise<void> {
    this.#open(await api.getPractice(this.#level), stopgap);
  }
  async #begin(): Promise<void> {
    try {
      this.#open(await api.startRound({ level: this.#level }));
    } catch (e) {
      if (!struggling(e)) throw e;
      await this.#practice(true);
    }
  }
  async #load(): Promise<void> {
    let s: State;
    try {
      s = await api.getState();
    } catch (e) {
      if (!struggling(e)) throw e;
      if (!this.round || this.round.id) await this.#practice(true);
      return;
    }
    await this.#enter(s);
  }
  async #firstLoad(): Promise<void> {
    try {
      await this.#load();
    } finally {
      this.#loadBoard();
    }
  }
  async #fresh(): Promise<void> {
    if (!this.round) return this.#firstLoad(); // it failed before, so it isn't known yet whether anyone is signed in
    if (this.stopgap) {
      // Is saved progress back? This doesn't wait long, so that practice stays quick while it isn't.
      const s = await api.getState(3000).catch((e) => {
        if (struggling(e)) return null;
        throw e;
      });
      if (!s) return this.#practice(true);
      this.#take(s);
      this.#loadBoard();
      if (s.round && answered(s.round) < s.round.items.length) {
        this.#open(s.round);
        return this.say("Your saved progress is back, so here's the round you'd started.");
      }
    }
    if (this.user) await this.#begin();
    else await this.#practice();
  }
  async #again(): Promise<void> {
    const r = this.round!;
    if (r.id) {
      try {
        return this.#open(await api.startRound({ level: r.level, retry: true }));
      } catch (e) {
        if (!struggling(e)) throw e;
      }
    }
    const missed = r.items.filter((q) => !isRight(q));
    this.#open({ ...r, id: null, retry: true, items: missed.map((q) => ({ ...q, picked: null })) }, this.stopgap || !!r.id);
  }
  async #loadBoard(): Promise<void> {
    const want = this.span;
    if (!this.#hasBoard) {
      this.boardNote = "The leaderboard isn't set up yet.";
      return this.changed();
    }
    try {
      const rows = await api.getBoard(want);
      if (want !== this.span) return;
      this.rows = rows;
      this.boardNote = rows.length ? "" : "No scores yet. The first one is yours to take.";
    } catch {
      if (want !== this.span) return;
      this.rows = [];
      this.boardNote = "Couldn't load the leaderboard.";
    }
    this.changed();
  }
  // For someone who is no longer signed in, whether or not the rest of the page can be updated.
  async #leave(): Promise<void> {
    this.user = null;
    this.changed();
    await this.#load().catch(() => {});
    this.#loadBoard();
  }

  // What the player can do.

  start = () => this.#run(() => this.#firstLoad());

  // Any button was tapped. This comes before what the button does.
  tapped(id: string): void {
    if (id !== "del") this.sure = false;
    if (!this.#busy) this.message = "";
    this.changed();
  }
  pickLevel = (level: number) =>
    this.#run(async () => {
      const was = this.#level;
      this.#level = level;
      try {
        await this.#fresh();
      } catch (e) {
        this.#level = was;
        throw e;
      }
    });
  newRound = () => this.#run(async () => { await this.#fresh(); this.#toTop(); });
  retry = () => this.#run(async () => { await this.#again(); this.#toTop(); });
  next = () => {
    if (this.#busy) return;
    this.at++;
    this.changed();
    this.#toTop();
  };
  async answer(pick: number): Promise<void> {
    const r = this.round;
    const n = this.at;
    const q = r?.items[n];
    if (!r || !q || q.picked !== null) return;
    await this.#run(async () => {
      if (r.id) {
        try {
          r.items[n] = await api.sendAnswer({ round: r.id, n, pick });
        } catch (e) {
          if (unclear(e)) this.#lost = { id: r.id, n, picks: [...(this.#lost?.picks ?? []), pick] };
          throw e;
        }
        this.#lost = null;
      } else q.picked = pick;
      const finished = answered(r) === r.items.length;
      if (finished && !r.retry && !this.stopgap) this.best[r.level] = Math.max(this.best[r.level] || 0, r.items.filter(isRight).length);
      this.reveals++;
      this.changed();
      if (r.id && finished) this.#loadBoard();
    });
  }
  showBoard(span: Span): void {
    this.span = span;
    this.changed();
    this.#loadBoard();
  }
  signIn = () =>
    this.#run(async () => {
      // A full address, because a failed sign-in on a preview comes back by way of production.
      const { url } = await api.signIn("/", location.origin + "/");
      location.href = url;
    });
  signOut = () =>
    this.#run(async () => {
      await api.signOut();
      await this.#leave();
      this.say("You're signed out.");
      this.#toTop();
    });
  // Takes two taps.
  deleteAccount = () => {
    if (this.sure) return this.#run(() => this.#delete());
    this.sure = true;
    this.changed();
  };
  async #delete(): Promise<void> {
    let done = "Your account and scores are deleted.";
    try {
      await api.deleteAccount();
    } catch (e) {
      if (unclear(e)) this.#maybeDeleted = true;
      if (!this.#maybeDeleted || statusOf(e) !== 401) throw e;
      done = "You're signed out, most likely because your first try did delete your account.";
    }
    this.#maybeDeleted = false;
    await api.signOut().catch(() => {}); // clears the cookie, in case the reply that would have was lost
    await this.#leave();
    this.sure = false;
    this.say(done);
    this.#toTop();
  }
  // Coming back to the tab, or back online, picks up answers given on another device and anything that didn't load before.
  // It happens in the background, so it doesn't hold up an answer, and what it finds is dropped if the player got there first.
  checkIn = async (): Promise<void> => {
    if (document.visibilityState !== "visible" || this.#busy) return;
    const r = this.round;
    if (!r) return this.start();
    const k = answered(r);
    if (this.stopgap ? k : !r.id) return;
    const s = await api.getState().catch(() => null);
    if (!s || this.#busy || this.round !== r || answered(r) !== k) return;
    if (this.stopgap) {
      return this.#run(async () => {
        await this.#enter(s);
        this.#loadBoard();
        if (this.user && !this.stopgap) this.say("Your saved progress is back.");
      });
    }
    if (s.user && s.round && (s.round.id !== r.id || answered(s.round) !== k)) {
      this.best = s.best;
      this.#open(s.round);
    }
  };
}
