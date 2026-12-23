// Creates and updates the tables. Runs as the build step on Vercel, and does nothing until the database is configured.
import { getMigrations } from "better-auth/db/migration";
import pg from "pg";
import { auth, canSignIn, missing } from "./lib/auth.ts";
import { directUrl, pool } from "./lib/db.ts";
import { applyMigrations } from "./lib/migrations.ts";
import { seed } from "./seed.ts";

if (!auth) {
  console.log(`Practice mode only. Still to set: ${missing.join(", ")}`);
} else {
  // A change that has to wait for a busy table makes every later query on that table wait too, so give up before long.
  const db = new pg.Pool({ connectionString: directUrl!, connectionTimeoutMillis: 15_000, lock_timeout: 10_000 });
  // Better Auth looks after its own tables ("user", session, account), and ours refer to them.
  const { runMigrations } = await getMigrations({ ...auth.options, database: db });
  await runMigrations();
  const client = await db.connect();
  await applyMigrations(client);
  client.release();
  if (process.env.VERCEL_ENV === "preview") await seed(db);
  await db.end();
  const needed = `GITHUB_CLIENT_ID and ${process.env.VERCEL_ENV === "preview" ? "OAUTH_PROXY_SECRET" : "GITHUB_CLIENT_SECRET"}`;
  console.log(`Database is ready.${canSignIn ? "" : ` Sign-in is off until ${needed} are set.`}`);
}
await pool?.end();
