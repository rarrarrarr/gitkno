# Git quiz

Ten Git questions at a time, with GitHub sign-in, saved progress and a leaderboard. Vercel hosts it and Neon stores the data.

## Put it online

1. **GitHub:** push this folder to a new repository.
2. **Vercel:** choose Add New > Project, import the repository and deploy. Practice mode works right away.
3. **Neon:** in the Vercel project, open Storage, create a Neon database and connect it to the project. This sets `DATABASE_URL`.
4. **GitHub sign-in:** in GitHub, go to Settings > Developer settings > OAuth Apps > New OAuth App.
   - Homepage URL: `https://YOUR-SITE.vercel.app`
   - Authorization callback URL: `https://YOUR-SITE.vercel.app/api/auth/callback/github`
5. **Environment variables:** in the Vercel project settings, add these for Production:
   - `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`, from the OAuth app
   - `BETTER_AUTH_SECRET`, a random string of 32 or more characters from a password manager
6. **Redeploy** from the Deployments tab. The build creates the tables.

If you add a custom domain, update both URLs in the OAuth app and redeploy.

## Preview deployments

Every branch and pull request gets its own preview. Without more setup, previews have practice mode only. To give them a leaderboard with made-up players:

1. In Neon, create a second project, so that previews can't reach real data or use up its compute hours.
2. In the Vercel project settings, add these for **Preview only**:
   - `PREVIEW_DATABASE_URL`, the second project's connection string
   - `BETTER_AUTH_SECRET`, a different random string from the production one

To let people sign in on previews too:

1. In the Vercel project settings, add `OAUTH_PROXY_SECRET` for **Production and Preview**. It's a new random string of 32 or more characters, the same in both.
2. Add `GITHUB_CLIENT_ID` for Preview, with the same value as in production. Previews don't need `GITHUB_CLIENT_SECRET`.
3. Redeploy production first, then the preview.

GitHub only sends people back to the production address, so production finishes the sign-in and hands the profile to the preview, encrypted. This is Better Auth's [OAuth proxy](https://www.better-auth.com/docs/plugins/oauth-proxy). The account is saved in the preview database only.

- **Keep the secret private.** With it, someone could sign in to a preview as anyone, or trick a player into sending them their GitHub profile and email address. They couldn't sign in to the live site with it, because production never accepts a profile from elsewhere.
- **Leave Git Fork Protection on** in the Vercel project's settings, so that nobody else's pull request is built with these values unless you allow it.
- **Changes to sign-in itself** can't be fully tried on a preview, because production's half is still the old version. That includes some Better Auth upgrades.

Previews ignore `DATABASE_URL`. They all share the one preview database, and each preview build replaces the made-up players.

## Run it on your computer

Needs Node 26, the version Vercel uses, and a database, such as a separate Neon branch.

    npm install
    cp .env.example .env    # then fill it in
    npm run migrate
    npm run dev

All the code is TypeScript. Node runs the server code as it is, Vercel compiles it, and esbuild prepares the page. None of them checks the types, so run `npm run typecheck`, which also runs in every Vercel build.

GitHub allows one callback URL per OAuth app, so make a second app for `http://localhost:3000/api/auth/callback/github`.

## Tests

    npm test

This checks the questions, practice mode and what the page does when something fails, and runs in every Vercel build, so a failure stops the deploy. The sign-in, scoring and leaderboard tests need a throwaway Postgres on your computer, and are skipped without one. With Docker running:

    docker run --rm -d -p 54329:5432 -e POSTGRES_PASSWORD=test postgres:18

Then set `TEST_DATABASE_URL` to `postgres://postgres:test@localhost:54329/postgres` and run `npm test` again. GitHub Actions runs everything on each pull request.

    npm run test:browser

This plays the quiz in a real browser with [Playwright](https://playwright.dev), using Edge on Windows and Chrome elsewhere. It checks what the other tests can't see, such as the page jumping while it loads, and looks for accessibility problems with [axe](https://github.com/dequelabs/axe-core). It starts its own local server. Without `TEST_DATABASE_URL`, the tests that sign in are skipped. Don't run it at the same time as `npm test` with the same database.

## Package updates

Once a week, [Dependabot](https://docs.github.com/en/code-security/dependabot) opens pull requests for new versions of the packages and GitHub Actions, following `.github/dependabot.yml`. It waits until a version is 7 days old, because hijacked releases are usually found within days. `.npmrc` makes npm wait just as long, also for the packages that our packages use. Security fixes don't wait: Dependabot offers those as soon as they're known. Before merging a Better Auth update, sign in on its preview, because the tests can't sign in through GitHub.

## Changing the database

Add a file to `migrations/` with the next number, such as `002_round-hints.sql`, and write the change in SQL. Each build runs the files that its database hasn't had yet, using [node-pg-migrate](https://salsita.github.io/node-pg-migrate/). If one fails, the whole run is undone and the deploy stops, so the live site stays as it was.

- **Never edit a migration once it's on `main`.** Databases that already ran it won't run it again. Add a new one instead.
- **Keep the live version working.** Migrations run during the build, while the old code is still in use. To remove or rename a column, first deploy code that doesn't use it, then remove it in a later pull request.
- **Take a snapshot first** if the change touches existing data: in Neon, open the `gitkno` project, then Backup & Restore. The free plan keeps one manual snapshot, so delete the previous one first.
- **Previews share one database.** If you edit a migration after its preview was built, or drop the branch, the preview database still has the old version. To reset it, run `drop schema public cascade; create schema public;` in the SQL Editor of the **`gitkno-preview`** project and redeploy the preview. That deletes the made-up players, which the build adds again, and any accounts from signing in on previews.

Better Auth's tables aren't in here. It creates and updates them itself, just before these run.

## Where things are

| File | What it does |
|---|---|
| `web/view.tsx` | What the page looks like, using Preact |
| `web/quiz.ts` | What the page knows and does: the round, messages, and handling failures |
| `web/api.ts` | The page's requests to the API |
| `web/page.tsx` | Where the page's script starts |
| `web/index.html` | The styles, and the HTML around the page |
| `bundle.ts`, `build.ts` | Turn `web/` into `public/`, which isn't committed. The starting HTML comes from the same code as the page, so it shows before the script runs |
| `api/index.ts` | Every API route, using Hono |
| `lib/api-types.ts` | What the API sends to the page |
| `lib/requests.ts` | What the page sends to the API. The API checks it with Zod, and the page uses the types |
| `lib/quiz.ts` | Rounds, answer checking and leaderboard queries |
| `lib/questions.ts` | The questions. Only add to the end, since saved answers refer to positions |
| `lib/auth.ts` | GitHub sign-in and account deletion, using Better Auth. Previews sign in by way of production |
| `test/` | The tests. `.github/workflows/test.yml` runs them on GitHub |
| `migrations/`, `migrate.ts` | Changes to the tables, applied during each build that has a database |
| `seed.ts` | Made-up players for previews |
| `dev.ts` | The local server |

Signed-out visitors see a leaderboard that can be up to 15 minutes old. That lets the database sleep, since Neon Free limits how long it can be awake each month. Signed-in users always see live scores.

A rate limit in the Vercel project's Firewall settings, not in this repository, watches for more than 400 requests to `/api` in 10 minutes from one address. It only logs them for now. If it's ever set to block, the page asks the player to wait a few minutes. People on the same Wi-Fi usually share an address, so raise the limit before a whole class uses the quiz.

Answers are checked on the server, so nobody can post a made-up score. They can still look answers up.
