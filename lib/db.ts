import pg from "pg";
import { attachDatabasePool } from "@vercel/functions";

// Previews have their own database. They never use DATABASE_URL, even if it's set for them by mistake.
export const databaseSetting = process.env.VERCEL_ENV === "preview" ? "PREVIEW_DATABASE_URL" : "DATABASE_URL";
const url = process.env[databaseSetting];

export const pool = url ? new pg.Pool({ connectionString: url, max: 5, idleTimeoutMillis: 5000 }) : null;

if (pool) {
  pool.on("error", (e) => console.error("Idle database connection failed:", e.message));
  attachDatabasePool(pool); // closes idle connections before Vercel suspends the function
}
