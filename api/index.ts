// Every /api request lands here (see vercel.json).
import { zValidator } from "@hono/zod-validator";
import { getSessionCookie } from "better-auth/cookies";
import { Hono, type Context } from "hono";
import { csrf } from "hono/csrf";
import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";
import type { State } from "../lib/api-types.ts";
import { auth, canSignIn, origins } from "../lib/auth.ts";
import * as quiz from "../lib/quiz.ts";

type User = NonNullable<typeof auth>["$Infer"]["Session"]["user"];

// The page shows this message to the player.
const fail = (c: Context, status: ContentfulStatusCode, error: string) => c.json({ error }, status);

// Better Auth connects to the database on its first call, even for someone who isn't signed in, and that wakes Neon.
const userOf = async (req: Request): Promise<User | null> =>
  auth && getSessionCookie(req) ? ((await auth.api.getSession({ headers: req.headers }))?.user ?? null) : null;

const visitor = createMiddleware<{ Variables: { user: User | null } }>(async (c, next) => {
  c.set("user", await userOf(c.req.raw));
  await next();
});
const signedIn = createMiddleware<{ Variables: { user: User } }>(async (c, next) => {
  const user = await userOf(c.req.raw);
  if (!user) return fail(c, 401, "Sign in first");
  c.set("user", user);
  await next();
});

const level = z.int().min(0).max(3);
const practiceQuery = z.object({ level: z.coerce.number().pipe(level).default(0) });
const roundBody = z.object({ level, retry: z.boolean().default(false) });
const answerBody = z.object({ round: z.uuid(), n: z.int().min(0).max(99), pick: z.int().min(0).max(3) });

const app = new Hono().basePath("/api");

// Better Auth answers these itself, including signing in and out and deleting an account.
app.all("/auth/*", (c) => (auth ? auth.handler(c.req.raw) : fail(c, 503, "Sign-in isn't set up yet")));

app.use(async (c, next) => {
  c.header("cache-control", "no-store");
  await next();
});
// Stops other sites from sending changes in a player's name. Browsers already block other sites from sending JSON here, and
// the routes below accept nothing else.
app.use(csrf({ origin: origins }));

app.get("/practice", zValidator("query", practiceQuery, (r, c) => (r.success ? undefined : fail(c, 400, "Unknown level"))), (c) =>
  c.json(quiz.practice(c.req.valid("query").level)));

app.get("/state", visitor, async (c) => {
  const user = c.get("user");
  const [round, best] = user ? await Promise.all([quiz.current(user.id), quiz.best(user.id)]) : [null, {}];
  return c.json({ ready: canSignIn, board: Boolean(auth), user: user ? { name: user.name, image: user.image } : null, round, best } satisfies State);
});

app.get("/board", visitor, async (c) => {
  if (!auth) return fail(c, 503, "The leaderboard isn't set up yet");
  const user = c.get("user");
  const week = c.req.query("span") !== "all";
  return c.json(await (user ? quiz.board(user.id, week) : quiz.publicBoard(week)));
});

app.post("/round", signedIn, zValidator("json", roundBody, (r, c) => (r.success ? undefined : fail(c, 400, "Unknown level"))), async (c) => {
  const { level, retry } = c.req.valid("json");
  return c.json(await quiz.start(c.get("user").id, level, retry));
});

app.post("/answer", signedIn, zValidator("json", answerBody, (r, c) => (r.success ? undefined : fail(c, 400, "Bad answer"))), async (c) => {
  const { round, n, pick } = c.req.valid("json");
  const item = await quiz.answer(c.get("user").id, round, n, pick);
  return item ? c.json(item) : fail(c, 409, "That question was already answered");
});

app.notFound((c) => fail(c, 404, "Not found"));
app.onError((e, c) => {
  if (e instanceof HTTPException) return fail(c, e.status as ContentfulStatusCode, e.status === 403 ? "Wrong site" : e.message);
  console.error(e);
  return fail(c, 500, "Something went wrong");
});

export default app;
