import type { PoolClient } from "pg";
import { runner } from "node-pg-migrate";

// Runs the files in migrations/ that this database hasn't had yet, in order, and records their names in the pgmigrations
// table. If one fails, everything from this run is undone.
export async function applyMigrations(client: PoolClient, dir = "migrations"): Promise<void> {
  await runner({
    dbClient: client,
    dir,
    direction: "up",
    migrationsTable: "pgmigrations",
    singleTransaction: true, // the default according to the docs, but only for the command line
    advisoryLockMode: "wait", // if another build is migrating, let it finish first
  });
}
