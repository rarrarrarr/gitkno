import pg from "pg";
import { attachDatabasePool } from "@vercel/functions";

// Previews have their own database. They never use DATABASE_URL, even if it's set for them by mistake.
export const databaseSetting = process.env.VERCEL_ENV === "preview" ? "PREVIEW_DATABASE_URL" : "DATABASE_URL";

// Neon's addresses say sslmode=require. pg 8 fully checks the server's certificate for that, but warns that pg 9 won't.
// verify-full keeps the full check. An address without sslmode, such as a database on this computer, stays as it is.
export const verified = (address: string) => address.replace(/([?&]sslmode=)(?:prefer|require|verify-ca)(?=&|$)/, "$1verify-full");
const setting = process.env[databaseSetting];
const url = setting && verified(setting);

// Neon's pooled address can hand each transaction to a different connection, which breaks the lock that migrations hold.
// The direct address is the same without "-pooler".
export const direct = (address: string) => address.replace(/(@ep-[^.@/]+)-pooler\./, "$1.");
export const directUrl = url && direct(url);

// Without the two time limits, a database that stops responding would hold every request until Vercel ends it. Neon takes
// about a second to wake up. The query limit is on this side because Neon's pooled connections don't accept statement_timeout.
export const pool = url
  ? new pg.Pool({ connectionString: url, max: 5, idleTimeoutMillis: 5000, connectionTimeoutMillis: 5000, query_timeout: 8000 })
  : null;

if (pool) {
  pool.on("error", (e) => console.error("Idle database connection failed:", e.message));
  // Better Auth borrows connections without listening for errors, and an error that nobody hears ends the whole process.
  // Nothing is hidden by this, because the query that was running fails with the same error.
  pool.on("connect", (client) => client.on("error", () => {}));
  // It also gives them back after a query runs out of time, still waiting for the old reply. Closing them here stops the pool
  // from handing them to the next request.
  pool.on("release", (_error, client) => {
    if (!(client as unknown as { readyForQuery: boolean }).readyForQuery) client.end().catch(() => {});
  });
  attachDatabasePool(pool); // closes idle connections before Vercel suspends the function
}
