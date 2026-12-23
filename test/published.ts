import { execFileSync } from "node:child_process";

export const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

// The commit on main to compare with: PUBLISHED_COMMIT, or where this branch left origin/main. Null without git history.
export function publishedCommit(): string | null {
  if (process.env.PUBLISHED_COMMIT) return process.env.PUBLISHED_COMMIT;
  try {
    return git("merge-base", "origin/main", "HEAD").trim();
  } catch {
    return null;
  }
}
