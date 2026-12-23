import { AxeBuilder } from "@axe-core/playwright";
import { expect, test as base, type Page } from "@playwright/test";
import type { BoardRow, Round } from "../../lib/api-types.ts";
import { QUESTIONS } from "../../lib/questions.ts";

const test = base.extend<{ signIn: () => Promise<string> }>({
  // Only this computer, so that the tests don't depend on the fonts and pictures of other sites.
  page: async ({ page }, use) => {
    await page.route((url) => url.hostname !== "localhost", (route) => route.abort());
    await use(page);
  },
  // GitHub can't be part of a test, so this makes the account and the cookie that signing in would. Returns the name.
  signIn: async ({ context }, use, info) => {
    const { auth } = await import("../../lib/auth.ts");
    const { betterAuth } = await import("better-auth");
    const { testUtils } = await import("better-auth/plugins");
    await use(async () => {
      const { test: helpers } = await betterAuth({ ...auth!.options, plugins: [testUtils()] }).$context;
      const name = `${info.project.name}-${info.testId}-${Date.now()}`;
      const user = await helpers.saveUser(helpers.createUser({ name, email: `${name}@example.invalid` }));
      await context.addCookies(await helpers.getCookies({ userId: user.id, domain: "localhost" }));
      return name;
    });
  },
});
const needsDatabase = () => test.skip(!process.env.DATABASE_URL, "TEST_DATABASE_URL isn't set");

// Opens the page with slow replies, and returns how much things moved while it loaded. 0 is not at all.
async function movement(page: Page): Promise<number> {
  await page.addInitScript(() => {
    const seen = ((window as any).moved = [] as number[]);
    new PerformanceObserver((list) => list.getEntries().forEach((e) => seen.push((e as any).value))).observe({ type: "layout-shift", buffered: true });
  });
  // One after the other, so that each part of the page appears on its own.
  const wait = { state: 200, practice: 300, round: 300, board: 700 } as Record<string, number>;
  await page.route("**/api/**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, wait[new URL(route.request().url()).pathname.slice(5)] ?? 0));
    await route.continue();
  });
  await page.goto("/");
  await expect(page.locator("#o button")).toHaveCount(4);
  await expect(page.locator("#bl li, #bs:not(:empty)").first()).toBeVisible();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 100))));
  return page.evaluate(() => (window as any).moved.reduce((a: number, b: number) => a + b, 0));
}
// Signed-out rounds come with the answers. Returns which button is right for each question.
async function openPractice(page: Page): Promise<number[]> {
  const reply = page.waitForResponse("**/api/practice?*");
  await page.goto("/");
  const round = (await (await reply).json()) as Round;
  await expect(page.locator("#c")).toHaveText("Question 1 of 10");
  return round.items.map((q) => q.right!);
}

// Waits until the page has stopped scrolling, and returns where. A person takes at least this long between two taps. Chrome
// drops a scroll that's asked for within a few milliseconds of another, so going on faster than anyone could fails at random.
const stopped = (page: Page) => page.evaluate(async () => {
  let last = -1;
  for (let same = 0; same < 6; last = scrollY) {
    await new Promise(requestAnimationFrame);
    same = scrollY === last ? same + 1 : 0;
  }
  return scrollY;
});

// Checks what's on the page now for accessibility problems, such as low contrast and buttons without names, in both color
// schemes. Returns one line for each problem.
async function problems(page: Page): Promise<string[]> {
  const found: string[] = [];
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    const axe = new AxeBuilder({ page });
    if (colorScheme === "dark") axe.withRules("color-contrast"); // the rest is the same in both
    const { violations } = await axe.analyze();
    for (const v of violations) for (const n of v.nodes) found.push(`${colorScheme}: ${v.id} at ${n.target}: ${n.failureSummary}`);
  }
  return found;
}

test("nothing jumps while the page loads", async ({ page }) => {
  expect(await movement(page)).toBe(0);
});

test("nothing jumps while the page loads for someone signed in", async ({ page, signIn }) => {
  needsDatabase();
  const name = await signIn();
  expect(await movement(page)).toBe(0);
  await expect(page.locator("#who")).toHaveText(`Signed in as ${name}`);
});

test("nothing moves sideways when a scrollbar appears, and nothing is too wide", async ({ page }) => {
  await openPractice(page);
  const left = () => page.locator("#lv").evaluate((e) => e.getBoundingClientRect().left);
  const { width } = page.viewportSize()!;
  await page.setViewportSize({ width, height: 3000 });
  const before = await left();
  await page.setViewportSize({ width, height: 400 });
  expect(await page.evaluate(() => document.documentElement.scrollHeight > innerHeight)).toBe(true);
  expect(await left()).toBe(before);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
});

test("a whole round works from the keyboard, and each explanation is brought into view", async ({ page }) => {
  const right = await openPractice(page);
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 500 });
  for (let n = 0; n < 10; n++) {
    await expect(page.locator("#c")).toHaveText(`Question ${n + 1} of 10`);
    await page.keyboard.press(String(((right[n] + (n < 7 ? 0 : 1)) % 4) + 1));
    await expect(page.locator("#v")).toHaveText(n < 7 ? "Correct" : "Not quite");
    await expect(page.locator("#next")).toBeFocused();
    await expect(page.locator("#next")).toBeInViewport({ ratio: 1 });
    await stopped(page);
    await page.keyboard.press("Enter");
    expect(await stopped(page), "back at the top").toBe(0);
  }
  await expect(page.locator("#r h2")).toHaveText("7 of 10 landed on main");
  await expect(page.locator("#again")).toHaveText("Retry the 3 you missed");
});

test("going on while the page is still gliding to an explanation starts the next question at the top", async ({ page }) => {
  const right = await openPractice(page);
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 400 });
  for (let n = 0; n < 3; n++) {
    // All in the page, because the glide is over in about a third of a second.
    const scrolled = await page.evaluate(async (pick) => {
      const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
      document.querySelector<HTMLElement>(`#o [data-j="${pick}"]`)!.click();
      for (let tries = 0; !scrollY && tries < 200; tries++) await wait(5);
      await wait(50);
      const during = scrollY;
      document.querySelector<HTMLElement>("#next")!.click();
      await wait(500);
      return { during, after: scrollY };
    }, right[n]);
    expect(scrolled.during).toBeGreaterThan(0);
    expect(scrolled.after).toBe(0);
  }
});

test("the commit graph follows the answers and fits the window", async ({ page }) => {
  const right = await openPractice(page);
  for (const pick of [right[0], (right[1] + 1) % 4]) {
    await page.locator(`#o [data-j="${pick}"]`).click();
    await page.locator("#next").click();
  }
  const graph = page.locator("#g");
  await expect(graph).toContainText("1 on main, 1 branched off");
  const { width, height } = page.viewportSize()!;
  await page.setViewportSize({ width: width - 40, height });
  // The last dot is 16 pixels from the right edge, whatever the width.
  await expect.poll(() => graph.evaluate((svg) => {
    const dots = [...svg.querySelectorAll("circle")].map((c) => c.cx.baseVal.value);
    return svg.clientWidth - Math.max(...dots);
  })).toBe(16);
});

test("no accessibility problems in a round, its results or a message", async ({ page }) => {
  // Always the same questions, so that this can't fail for some rounds only. The first one has code.
  const items = [...QUESTIONS].sort((a, b) => b[2].length - a[2].length).slice(0, 2)
    .map(([level, text, code, options, why]) => ({ level, text, code, options, why, right: 0, picked: null }));
  await page.route("**/api/practice?*", (route) => route.fulfill({ json: { id: null, level: 0, retry: false, items } satisfies Round }));
  await page.goto("/");
  await expect(page.locator("#o button")).toHaveCount(4);
  await expect(page.locator("#bl li, #bs:not(:empty)").first()).toBeVisible();
  expect(await problems(page), "a question").toEqual([]);

  await page.locator('#o [data-j="1"]').click();
  await expect(page.locator("#v")).toHaveText("Not quite");
  expect(await problems(page), "a wrong answer").toEqual([]);

  await page.locator("#next").click();
  await page.locator('#o [data-j="0"]').click();
  await expect(page.locator("#v")).toHaveText("Correct");
  expect(await problems(page), "a right answer").toEqual([]);

  await page.locator("#next").click();
  await expect(page.locator("#r h2")).toHaveText("1 of 2 landed on main");
  expect(await problems(page), "the results").toEqual([]);

  await page.route("**/api/practice?*", (route) => route.abort());
  await page.locator("#new").click();
  await expect(page.locator("#m")).toContainText("Check your connection");
  expect(await problems(page), "a message").toEqual([]);
});

test("no accessibility problems for someone signed in and on the leaderboard", async ({ page, signIn }) => {
  needsDatabase();
  const name = await signIn();
  await page.route("**/api/board?*", (route) => route.fulfill({
    json: [{ rank: 1, points: 12, name: "someone-else", image: null, me: false }, { rank: 2, points: 3, name, image: null, me: true }] satisfies BoardRow[],
  }));
  await page.goto("/");
  await expect(page.locator("#who")).toHaveText(`Signed in as ${name}`);
  await expect(page.locator("#o button")).toHaveCount(4);
  await expect(page.locator("#bl li")).toHaveCount(2);
  expect(await problems(page)).toEqual([]);
});

test("answers are saved, count on the leaderboard, and go away with the account", async ({ page, signIn }) => {
  needsDatabase();
  const name = await signIn();
  await page.goto("/");
  let correct = 0;
  for (let n = 0; n < 10; n++) {
    await expect(page.locator("#c")).toHaveText(`Question ${n + 1} of 10`);
    await page.locator('#o [data-j="0"]').click();
    await expect(page.locator("#v")).toHaveText(/^(Correct|Not quite)$/);
    if ((await page.locator("#v").textContent()) === "Correct") correct++;
    if (n === 4) await page.reload(); // goes on with the next question
    else await page.locator("#next").click();
  }
  await expect(page.locator("#r h2")).toHaveText(`${correct} of 10 landed on main`);
  await expect(page.locator("#bl .me")).toHaveCount(correct ? 1 : 0);

  await page.locator("#del").click();
  await page.locator("#del").click();
  await expect(page.locator("#m")).toHaveText("Your account and scores are deleted.");
  await expect(page.locator("#me")).toBeHidden();
  await page.locator("#all").click();
  await expect(page.locator("#bs:not(:empty), #bl li").first()).toBeVisible();
  await expect(page.locator("#bl")).not.toContainText(name);
});
