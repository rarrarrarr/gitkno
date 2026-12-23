// Creates the tables. Runs as the build step on Vercel, and does nothing until sign-in is configured.
import { readFile } from "node:fs/promises";
import { getMigrations } from "better-auth/db/migration";
import { auth, missing } from "./lib/auth.ts";
import { pool } from "./lib/db.ts";

if (process.env.VERCEL_ENV === "preview") {
  console.log("Preview build: leaving the database alone.");
} else if (!auth) {
  console.log(`Practice mode only. Still to set: ${missing.join(", ")}`);
} else {
  const { runMigrations } = await getMigrations(auth.options);
  await runMigrations();
  await pool!.query(await readFile(new URL("./schema.sql", import.meta.url), "utf8"));
  console.log("Database is ready.");
}
await pool?.end();
