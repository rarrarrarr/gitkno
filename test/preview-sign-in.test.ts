// Signing in on a preview, which goes through production. Both run here with a made-up GitHub and databases in memory.
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { memoryAdapter } from "better-auth/adapters/memory";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";

// This also runs in the Vercel build, where these are the real ones.
for (const k of ["DATABASE_URL", "PREVIEW_DATABASE_URL", "BETTER_AUTH_SECRET"]) delete process.env[k];
const { setUp } = await import("../lib/auth.ts");

const LIVE = "https://quiz.example";
const BRANCH = "https://quiz-git-x.example";
const BUILD = "https://quiz-abc123.example";
const PROXY_SECRET = "shared-only-for-tests-0123456789-0123456789";

const exchanges: string[] = []; // what GitHub was sent to finish each sign-in
mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.endsWith("/login/oauth/access_token")) {
    exchanges.push(String(init?.body));
    return Response.json({ access_token: "x", token_type: "bearer", scope: "read:user,user:email" });
  }
  if (url === "https://api.github.com/user") return Response.json({ id: 42, login: "ann", name: "Real Name", email: "ann@example.invalid", avatar_url: null });
  if (url === "https://api.github.com/user/emails") return Response.json([{ email: "ann@example.invalid", primary: true, verified: true }]);
  throw new Error(`unexpected request to ${url}`);
});

function site(env: Record<string, string>) {
  const data = { user: [], session: [], account: [], verification: [] } as Record<string, any[]>;
  const settings = {
    DATABASE_URL: "x", PREVIEW_DATABASE_URL: "x", VERCEL_PROJECT_PRODUCTION_URL: "quiz.example",
    GITHUB_CLIENT_ID: "client", OAUTH_PROXY_SECRET: PROXY_SECRET, ...env,
  };
  const { auth, canSignIn, origins } = setUp(settings as unknown as NodeJS.ProcessEnv, memoryAdapter(data));
  const get = (url: string, cookie = "") => auth!.handler(new Request(url, { headers: { cookie } }));
  return { auth: auth!, canSignIn, origins, data, get };
}
const live = (env = {}) => site({ VERCEL_ENV: "production", BETTER_AUTH_SECRET: "live-only-for-tests-0123456789-0123456789", GITHUB_CLIENT_SECRET: "real", ...env });
const preview = (env = {}) => site({
  VERCEL_ENV: "preview", BETTER_AUTH_SECRET: "preview-only-for-tests-0123456789-01234", VERCEL_BRANCH_URL: "quiz-git-x.example", VERCEL_URL: "quiz-abc123.example", ...env,
});
type Site = ReturnType<typeof site>;

const cookies = (res: Response) => res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
const goesTo = (res: Response) => res.headers.get("location") ?? "";
const player = async (s: Site, res: Response) => (await s.auth.api.getSession({ headers: new Headers({ cookie: cookies(res) }) }))?.user.name;

// What the page does when someone taps "Sign in". Returns where GitHub sends them afterwards.
async function begin(s: Site, address: string, seenAs = address) {
  const res = await s.auth.handler(new Request(`${seenAs}/api/auth/sign-in/social`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: address },
    body: JSON.stringify({ provider: "github", callbackURL: "/", errorCallbackURL: address + "/" }),
  }));
  assert.equal(res.status, 200);
  const github = new URL(((await res.json()) as { url: string }).url);
  const back = (result: string) => `${github.searchParams.get("redirect_uri")}?${result}&state=${encodeURIComponent(github.searchParams.get("state")!)}`;
  return { cookie: cookies(res), back };
}

for (const address of [BRANCH, BUILD]) {
  test(`signing in at ${address} saves the player in the preview only`, async () => {
    const [main, pre] = [live(), preview()];
    const { cookie, back } = await begin(pre, address);
    assert.ok(back("code=1").startsWith(`${LIVE}/api/auth/callback/github?`), "the one address GitHub accepts");
    const handOver = goesTo(await main.get(back("code=1")));
    assert.ok(handOver.startsWith(`${address}/`), handOver);
    assert.match(exchanges.at(-1)!, /client_secret=real/);

    const res = await pre.get(handOver, cookie);
    assert.equal(goesTo(res), "/");
    assert.equal(await player(pre, res), "ann");
    assert.deepEqual([main.data.user.length, main.data.session.length, main.data.account.length], [0, 0, 0]);

    assert.match(goesTo(await pre.get(handOver, cookie)), /error=/, "the link works only once");
    assert.equal(pre.data.session.length, 1);
  });
}

test("cancelling on GitHub leads back to the preview", async () => {
  const { back } = await begin(preview(), BRANCH);
  assert.equal(goesTo(await live().get(back("error=access_denied"))), `${BRANCH}/?error=access_denied`);
});

test("signing in on the live site doesn't involve previews", async () => {
  for (const secret of [PROXY_SECRET, ""]) {
    const main = live({ OAUTH_PROXY_SECRET: secret });
    const { cookie, back } = await begin(main, LIVE);
    const res = await main.get(back("code=1"), cookie);
    assert.equal(goesTo(res), "/");
    assert.equal(await player(main, res), "ann");
    assert.equal(main.data.user.length, 1);
  }
});

test("signing in on the live site works even if the server sees another address", async () => {
  const main = live();
  const { cookie, back } = await begin(main, LIVE, "http://internal.example");
  const res = await main.get(back("code=1").replace(LIVE, "http://internal.example"), cookie);
  assert.equal(await player(main, res), "ann");
});

// The secret is shared with previews, so it's the likeliest one to leak.
test("someone with the shared secret can't sign in to the live site as another player", async () => {
  const { derivePurposeKey } = await import(new URL("../node_modules/better-auth/dist/crypto/purpose.mjs", import.meta.url).href);
  const key = await derivePurposeKey(PROXY_SECRET, "oauth-proxy-profile");
  const forge = async (handOver: string, changes: object) => {
    const real = JSON.parse(await symmetricDecrypt({ key, data: new URL(handOver).searchParams.get("profile")! }));
    const profile = { ...real, userInfo: { ...real.userInfo, name: "victim" }, ...changes };
    return `?callbackURL=%2F&profile=${encodeURIComponent(await symmetricEncrypt({ key, data: JSON.stringify(profile) }))}`;
  };
  const pre = preview();
  const started = await begin(pre, BRANCH);
  const handOver = goesTo(await live().get(started.back("code=1")));
  const query = await forge(handOver, {});
  const res = await pre.get(`${BRANCH}/api/auth/callback/github/oauth-proxy${query}`, started.cookie);
  assert.equal(await player(pre, res), "victim", "the forgery is good enough for a preview");

  for (const path of ["callback/github/oauth-proxy", "callback/%67ithub/oauth-proxy", "callback/github/oauth-proxy/", "oauth-proxy-callback"]) {
    const main = live();
    const { cookie, back } = await begin(main, LIVE);
    const query = await forge(handOver, { state: new URL(back("")).searchParams.get("state") });
    assert.equal((await main.get(`${LIVE}/api/auth/${path}${query}`, cookie)).status, 404, path);
    assert.deepEqual([main.data.user.length, main.data.session.length], [0, 0], path);
  }
});

test("sign-in is only offered where it can work", () => {
  assert.equal(preview().canSignIn, true);
  assert.equal(preview({ OAUTH_PROXY_SECRET: "" }).canSignIn, false);
  assert.equal(preview({ GITHUB_CLIENT_ID: "" }).canSignIn, false);
  assert.equal(live({ OAUTH_PROXY_SECRET: "" }).canSignIn, true, "the live site doesn't depend on it");
  assert.equal(live({ GITHUB_CLIENT_SECRET: "" }).canSignIn, false);
});

test("each site accepts changes from its own addresses only", () => {
  assert.deepEqual(new Set(live().origins), new Set([LIVE]));
  assert.deepEqual(new Set(preview().origins), new Set([BRANCH, BUILD]));
  assert.deepEqual(setUp({ BETTER_AUTH_URL: "http://localhost:3000/" }, null).origins, ["http://localhost:3000"]);
});
