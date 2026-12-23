import { betterAuth } from "better-auth";
import { databaseSetting, pool } from "./db.ts";

const env = process.env;
const host = env.VERCEL_PROJECT_PRODUCTION_URL;

export const siteUrl = env.BETTER_AUTH_URL || (host ? `https://${host}` : "http://localhost:3000");

// What still has to be set up before anything can be saved or shown on the leaderboard.
export const missing = [databaseSetting, "BETTER_AUTH_SECRET"].filter((k) => !env[k]);
// Previews have a leaderboard but no sign-in, because GitHub only sends people back to one address.
export const canSignIn = !missing.length && Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET);

export const auth = missing.length
  ? null
  : betterAuth({
      baseURL: siteUrl,
      database: pool,
      secret: env.BETTER_AUTH_SECRET,
      socialProviders: canSignIn ? {
        github: {
          clientId: env.GITHUB_CLIENT_ID!,
          clientSecret: env.GITHUB_CLIENT_SECRET!,
          // The leaderboard is public, so keep the username and not the person's real name.
          mapProfileToUser: (p) => ({ name: p.login }),
        },
      } : {},
      session: { expiresIn: 60 * 60 * 24 * 60 },
      telemetry: { enabled: false },
    });
