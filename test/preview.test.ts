// Previews must stay away from the production database.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";

// Which database lib/db.ts picks, in a new process because it decides when it loads.
function host(env: Record<string, string>): string {
  const code = `import("./lib/db.ts").then(({ pool }) => console.log(pool ? new URL(pool.options.connectionString).hostname : "none"))`;
  return execFileSync(process.execPath, ["-e", code], { encoding: "utf8", env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env } }).trim();
}
const both = { DATABASE_URL: "postgres://x:x@production.invalid/x", PREVIEW_DATABASE_URL: "postgres://x:x@preview.invalid/x" };

test("previews use only their own database", () => {
  assert.equal(host({ ...both, VERCEL_ENV: "preview" }), "preview.invalid");
  assert.equal(host({ DATABASE_URL: both.DATABASE_URL, VERCEL_ENV: "preview" }), "none");
});

test("everything else uses only DATABASE_URL", () => {
  assert.equal(host({ ...both, VERCEL_ENV: "production" }), "production.invalid");
  assert.equal(host(both), "production.invalid");
  assert.equal(host({ PREVIEW_DATABASE_URL: both.PREVIEW_DATABASE_URL, VERCEL_ENV: "production" }), "none");
});
