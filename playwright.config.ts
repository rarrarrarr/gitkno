// `npm run test:browser`: a few tests in a real browser, for what the simulated one in test/page.test.ts can't see, such as
// layout, scrolling and focus. They use the real API through dev.ts, with the made-up settings below.
import { defineConfig } from "@playwright/test";

const site = "http://localhost:3123";
const database = process.env.TEST_DATABASE_URL ?? "";
if (database && !["localhost", "127.0.0.1"].includes(new URL(database).hostname)) throw new Error("TEST_DATABASE_URL must be a local database");
const settings = {
  PORT: "3123",
  DATABASE_URL: database,
  BETTER_AUTH_URL: site,
  BETTER_AUTH_SECRET: "only-for-tests-0123456789-0123456789",
  GITHUB_CLIENT_ID: "test",
  GITHUB_CLIENT_SECRET: "test",
  VERCEL_ENV: "",
};
Object.assign(process.env, settings); // so that the tests can sign someone in

export default defineConfig({
  testDir: "test/browser",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  timeout: 15_000,
  use: {
    baseURL: site,
    channel: process.platform === "win32" ? "msedge" : "chrome", // already installed, here and on GitHub
    launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] },
  },
  projects: [
    { name: "computer", use: { viewport: { width: 1200, height: 800 } } },
    { name: "phone", use: { viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true } },
  ],
  webServer: { command: "node migrate.ts && node dev.ts", url: site, env: settings },
});
