// Checks on the migration files that don't need a database. database.test.ts runs them.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { direct } from "../lib/db.ts";
import { git, publishedCommit } from "./published.ts";

test("migrations are numbered in order", () => {
  readdirSync("migrations").sort().forEach((file, i) => {
    assert.match(file, /^\d{3}_[a-z0-9-]+\.sql$/);
    assert.equal(Number(file.slice(0, 3)), i + 1, `${file} should have the next number`);
  });
});

// Databases that already ran a migration never run it again, so they would miss the edit.
test("published migrations are never edited, renamed or removed", (t) => {
  const base = publishedCommit();
  if (!base) return t.skip("no git history to compare with");
  const changed = git("diff", "--name-status", "--no-renames", "--diff-filter=a", base, "--", "migrations").trim();
  assert.equal(changed, "", "add a new migration instead");
});

test("migrations go around Neon's connection pooler", () => {
  assert.equal(direct("postgresql://me:a%2Fb@ep-cool-name-123-pooler.us-east-2.aws.neon.tech/quiz?sslmode=require"), "postgresql://me:a%2Fb@ep-cool-name-123.us-east-2.aws.neon.tech/quiz?sslmode=require");
  for (const url of ["postgresql://me:x-pooler.@ep-cool-name-123.us-east-2.aws.neon.tech/quiz", "postgres://postgres:test@localhost:54329/postgres"]) assert.equal(direct(url), url);
});
