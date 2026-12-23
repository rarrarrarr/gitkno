import pg from "pg";
import { attachDatabasePool } from "@vercel/functions";

export const pool = process.env.DATABASE_URL
  ? new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 5, idleTimeoutMillis: 5000 })
  : null;

if (pool) {
  pool.on("error", (e) => console.error("Idle database connection failed:", e.message));
  attachDatabasePool(pool); // closes idle connections before Vercel suspends the function
}
