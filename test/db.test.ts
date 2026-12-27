// The addresses that lib/db.ts connects to. Neon's say sslmode=require, which pg 9 will take to mean a weaker check.
import assert from "node:assert/strict";
import { test } from "node:test";

for (const k of ["VERCEL_ENV", "PREVIEW_DATABASE_URL"]) delete process.env[k];
const neon = (host: string, sslmode: string) => `postgresql://me:a%2Fb@${host}.us-east-2.aws.neon.invalid/quiz?sslmode=${sslmode}&channel_binding=require`;
process.env.DATABASE_URL = neon("ep-cool-name-123-pooler", "require");
const { directUrl, pool, verified } = await import("../lib/db.ts");

test("the site and the migrations fully check the database's certificate", () => {
  assert.equal(pool!.options.connectionString, neon("ep-cool-name-123-pooler", "verify-full"));
  assert.equal(directUrl, neon("ep-cool-name-123", "verify-full"));
});

test("only a weaker sslmode is changed", () => {
  assert.equal(verified("postgres://x:x@db.invalid/x?channel_binding=require&sslmode=require"), "postgres://x:x@db.invalid/x?channel_binding=require&sslmode=verify-full");
  for (const url of ["postgres://postgres:test@localhost:54329/postgres", "postgres://x:x@localhost/x?sslmode=disable", neon("ep-cool-name-123", "verify-full")]) assert.equal(verified(url), url);
});
