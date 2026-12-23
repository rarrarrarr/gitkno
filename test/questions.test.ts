import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { QUESTIONS, type Question } from "../lib/questions.ts";

const id = (q: Question) => `${q[1]}\n${q[2]}`;

// Saved answers hold a question's position and the picked option's position, so neither may ever change.
// Wording can be fixed. Changing the question and its right answer together counts as replacing it.
function problems(old: Question[], now: Question[]): string[] {
  const found: string[] = [];
  old.forEach((was, i) => {
    const is = now[i];
    const movedTo = now.findIndex((q) => id(q) === id(was));
    if (!is) found.push(`Question ${i} was removed: ${was[1]}`);
    else if (id(is) !== id(was) && movedTo >= 0) found.push(`Question ${i} moved to ${movedTo}: ${was[1]}`);
    else if (id(is) !== id(was) && is[3][0] !== was[3][0]) found.push(`Question ${i} was replaced: ${was[1]}`);
    else if (was[3].some((o, j) => is[3].includes(o) && is[3][j] !== o)) found.push(`Question ${i} has its options reordered: ${was[1]}`);
  });
  return found;
}

// The questions on main: the commit in QUESTIONS_BASE, or where this branch left origin/main.
async function published(): Promise<Question[] | null> {
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  let source: string;
  try {
    const base = process.env.QUESTIONS_BASE || git("merge-base", "origin/main", "HEAD").trim();
    source = git("show", `${base}:lib/questions.ts`);
  } catch (e) {
    if (process.env.QUESTIONS_BASE) throw e;
    return null;
  }
  const dir = await mkdtemp(join(tmpdir(), "questions-"));
  try {
    const file = join(dir, "questions.mts");
    await writeFile(file, source);
    return (await import(pathToFileURL(file).href)).QUESTIONS;
  } finally {
    await rm(dir, { recursive: true });
  }
}

test("every question is complete", () => {
  QUESTIONS.forEach(([level, text, code, options, why], i) => {
    assert.ok([1, 2, 3].includes(level), `question ${i}: level`);
    assert.ok(text.trim() && why.trim(), `question ${i}: text and why`);
    assert.equal(typeof code, "string", `question ${i}: code`);
    assert.equal(options.length, 4, `question ${i}: four options`);
    assert.equal(new Set(options).size, 4, `question ${i}: options differ`);
  });
  assert.equal(new Set(QUESTIONS.map(id)).size, QUESTIONS.length, "no question appears twice");
});

test("every level can fill a round", () => {
  for (const level of [1, 2, 3]) assert.ok(QUESTIONS.filter((q) => q[0] === level).length >= 10, `level ${level}`);
});

test("published questions keep their place", async (t) => {
  const old = await published();
  if (!old) return t.skip("no git history to compare with");
  assert.deepEqual(problems(old, QUESTIONS), []);
});

test("the check above catches each kind of mistake", () => {
  const q = (text: string, ...options: Question[3]): Question => [1, text, "", options, "why"];
  const a = q("A?", "a1", "a2", "a3", "a4"), b = q("B?", "b1", "b2", "b3", "b4"), c = q("C?", "c1", "c2", "c3", "c4");
  assert.deepEqual(problems([a, b], [a, b, c]), [], "adding to the end");
  assert.deepEqual(problems([a], [q("A, reworded?", "a1", "a2", "a3", "a4")]), [], "rewording the question");
  assert.deepEqual(problems([a], [q("A?", "a1, reworded", "a2", "a3", "a4")]), [], "rewording an option");
  assert.match(problems([a, b], [a])[0], /removed/);
  assert.match(problems([a, b], [b, a])[0], /moved/);
  assert.match(problems([a, b], [c, a, b])[0], /moved/);
  assert.match(problems([a], [c])[0], /replaced/);
  assert.match(problems([a], [q("A?", "a2", "a1", "a3", "a4")])[0], /reordered/);
});
