// Every /api request lands here (see vercel.json).
import { getSessionCookie } from "better-auth/cookies";
import type { State } from "../lib/api-types.ts";
import { auth, canSignIn, siteUrl } from "../lib/auth.ts";
import * as quiz from "../lib/quiz.ts";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const fail = (status: number, error: string) => json({ error }, status);
const int = (v: unknown, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function handle(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api\/?/, "").replace(/\/$/, "");
  if (path.startsWith("auth/")) return auth ? auth.handler(req) : fail(503, "Sign-in isn't set up yet");

  const route = `${req.method} ${path}`;
  if (route === "GET practice") {
    const level = Number(url.searchParams.get("level") || 0);
    return int(level, 3) ? json(quiz.practice(level)) : fail(400, "Unknown level");
  }

  // Better Auth connects to the database on its first call, even for someone who isn't signed in, and that wakes Neon.
  const user = auth && getSessionCookie(req) ? (await auth.api.getSession({ headers: req.headers }))?.user : null;
  if (route === "GET state") {
    const [round, best] = user ? await Promise.all([quiz.current(user.id), quiz.best(user.id)]) : [null, {}];
    return json({ ready: canSignIn, board: Boolean(auth), user: user ? { name: user.name, image: user.image } : null, round, best } satisfies State);
  }
  if (route === "GET board") {
    if (!auth) return fail(503, "The leaderboard isn't set up yet");
    const week = url.searchParams.get("span") !== "all";
    return json(await (user ? quiz.board(user.id, week) : quiz.publicBoard(week)));
  }

  if (!["POST round", "POST answer", "DELETE me"].includes(route)) return fail(404, "Not found");
  if (!user) return fail(401, "Sign in first");
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(siteUrl).origin) return fail(403, "Wrong site");

  if (route === "DELETE me") {
    await quiz.forget(user.id);
    return json({ ok: true });
  }
  const body = await req.json().catch(() => null);
  if (!body) return fail(400, "Expected JSON");
  if (route === "POST round") {
    return int(body.level, 3) ? json(await quiz.start(user.id, body.level, body.retry === true)) : fail(400, "Unknown level");
  }
  if (!UUID.test(body.round) || !int(body.n, 99) || !int(body.pick, 3)) return fail(400, "Bad answer");
  const item = await quiz.answer(user.id, body.round, body.n, body.pick);
  return item ? json(item) : fail(409, "That question was already answered");
}

export default {
  async fetch(req: Request) {
    try {
      return await handle(req);
    } catch (e) {
      console.error(e);
      return fail(500, "Something went wrong");
    }
  },
};
