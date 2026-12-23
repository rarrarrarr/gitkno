// Creates the tables. Runs as the build step on Vercel, and does nothing until the database is configured.
import { readFile } from "node:fs/promises";
import { getMigrations } from "better-auth/db/migration";
import { auth, canSignIn, missing } from "./lib/auth.ts";
import { pool } from "./lib/db.ts";
import { seed } from "./seed.ts";

if (!auth) {
  console.log(`Practice mode only. Still to set: ${missing.join(", ")}`);
} else {
  const { runMigrations } = await getMigrations(auth.options);
  await runMigrations();
  await pool!.query(await readFile(new URL("./schema.sql", import.meta.url), "utf8"));
  if (process.env.VERCEL_ENV === "preview") await seed(pool!);
  console.log(`Database is ready.${canSignIn ? "" : " Sign-in is off until GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are set."}`);
}
await pool?.end();
