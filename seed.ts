// Made-up players, so that previews have a leaderboard to show. migrate.ts runs this on preview builds only.
import type { Pool } from "pg";
import { QUESTIONS } from "./lib/questions.ts";

// More than the 20 that the leaderboard shows.
const NAMES = [
  "merge-marge", "rebase-ray", "stash-stella", "cherry-pick-charlie", "bisect-bea", "blame-blake", "fetch-fern", "detached-ed",
  "octo-otto", "squash-sasha", "reflog-remy", "submodule-sam", "tag-tess", "hook-hana", "patch-pat", "commit-cam", "branch-bryn",
  "clone-cleo", "diff-dee", "push-priya", "pull-paul", "remote-rio", "worktree-wren", "hunk-hugo", "amend-ada",
];

export async function seed(pool: Pool): Promise<void> {
  if (process.env.VERCEL_ENV !== "preview") throw new Error("Made-up players are only for previews");
  const db = await pool.connect();
  try {
    await db.query("begin");
    await db.query(`delete from "user" where id like 'preview-%'`);
    await db.query(
      `insert into "user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
       select 'preview-' || n, name, name || '@example.invalid', true, now(), now() from unnest($1::text[]) with ordinality as t(name, n)`, [NAMES]);
    // Each player gets one question fewer right than the one before. A third are old, so the two tabs differ.
    await db.query(
      `insert into answer (user_id, qid, ok, retry, at)
       select 'preview-' || n, qid, true, false, case when qid % 3 = 0 then now() - interval '10 days' else now() end
       from generate_series(1, $1::int) n, generate_series(0, $2::int - n) qid`, [NAMES.length, QUESTIONS.length - 1]);
    await db.query("commit");
  } catch (e) {
    await db.query("rollback");
    throw e;
  } finally {
    db.release();
  }
}
