import { betterAuth, type BetterAuthOptions } from "better-auth";
import { oAuthProxy } from "better-auth/plugins";
import { databaseSetting, pool } from "./db.ts";
import { clearPublicBoard } from "./quiz.ts";

// GitHub only sends people back to one address, the production one. So when someone signs in on a preview, production
// finishes with GitHub and hands their profile to the preview, encrypted with OAUTH_PROXY_SECRET. The preview then saves them
// in its own database.
function previewSignIn(production: string, secret: string, isPreview: boolean) {
  // currentURL keeps production's own sign-ins out of this, whatever address Vercel says a request came in on.
  const plugin = oAuthProxy({ productionURL: production, secret, currentURL: isPreview ? undefined : production });
  // Production only ever hands profiles over. Without these routes it can't be given one, so that someone who got hold of the
  // secret still couldn't sign in to the live site as another player.
  return isPreview ? plugin : { ...plugin, endpoints: {} };
}

export function setUp(env: NodeJS.ProcessEnv, database: BetterAuthOptions["database"] | null) {
  const isPreview = env.VERCEL_ENV === "preview";
  const address = (host: string | undefined) => (host ? [`https://${host}`] : []);
  const [production] = address(env.VERCEL_PROJECT_PRODUCTION_URL);
  // Each preview has two addresses: one for its branch, and one for that exact build.
  const previews = isPreview ? [...address(env.VERCEL_BRANCH_URL), ...address(env.VERCEL_URL)] : [];
  const siteUrl = previews[0] || env.BETTER_AUTH_URL || production || "http://localhost:3000";

  // What still has to be set up before anything can be saved or shown on the leaderboard.
  const missing = [databaseSetting, "BETTER_AUTH_SECRET"].filter((k) => !env[k]);
  const proxySecret = env.VERCEL_ENV && production ? env.OAUTH_PROXY_SECRET : undefined;
  // Previews don't need the client secret, because production is what talks to GitHub.
  const canSignIn = !missing.length && Boolean(env.GITHUB_CLIENT_ID && (isPreview ? proxySecret : env.GITHUB_CLIENT_SECRET));

  const auth = missing.length || !database
    ? null
    : betterAuth({
        baseURL: siteUrl,
        trustedOrigins: previews,
        database,
        secret: env.BETTER_AUTH_SECRET,
        socialProviders: canSignIn ? {
          github: {
            clientId: env.GITHUB_CLIENT_ID!,
            clientSecret: isPreview ? "only production has it" : env.GITHUB_CLIENT_SECRET!,
            // The leaderboard is public, so keep the username and not the person's real name.
            mapProfileToUser: (p) => ({ name: p.login }),
          },
        } : {},
        plugins: canSignIn && proxySecret ? [previewSignIn(production, proxySecret, isPreview)] : [],
        // freshAge 0 lets people delete their account however long ago they signed in. The page asks them to confirm.
        session: { expiresIn: 60 * 60 * 24 * 60, freshAge: 0 },
        // Their rounds and answers go too, because those tables refer to the user with "on delete cascade".
        user: { deleteUser: { enabled: true, afterDelete: clearPublicBoard } },
        telemetry: { enabled: false },
      });
  return { auth, canSignIn, missing, origins: [new URL(siteUrl).origin, ...previews] };
}

export const { auth, canSignIn, missing, origins } = setUp(process.env, pool);
