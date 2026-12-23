import { betterAuth } from "better-auth";
import { pool } from "./db.ts";

const env = process.env;
const host = env.VERCEL_PROJECT_PRODUCTION_URL;

export const siteUrl = env.BETTER_AUTH_URL || (host ? `https://${host}` : "http://localhost:3000");

// What still has to be set up before people can sign in.
export const missing = ["DATABASE_URL", "BETTER_AUTH_SECRET", "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"].filter((k) => !env[k]);

export const auth = missing.length
  ? null
  : betterAuth({
      baseURL: siteUrl,
      database: pool,
      secret: env.BETTER_AUTH_SECRET,
      socialProviders: {
        github: {
          clientId: env.GITHUB_CLIENT_ID!,
          clientSecret: env.GITHUB_CLIENT_SECRET!,
          // The leaderboard is public, so keep the username and not the person's real name.
          mapProfileToUser: (p) => ({ name: p.login }),
        },
      },
      session: { expiresIn: 60 * 60 * 24 * 60 },
      telemetry: { enabled: false },
    });
