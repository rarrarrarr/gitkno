# Git quiz

A Git quiz, live at https://gitkno.vercel.app. Read README.md first: it covers setup, running locally and where things are.

## Hosting

- Vercel Hobby hosts it. **Pushing to `main` deploys to production**, and that build runs `migrate.ts` against the production database.
- The database is Neon Free, project `gitkno`. Previews use a separate project, `gitkno-preview`, which holds made-up players and whoever signs in on a preview.
- Sign-in is GitHub OAuth through Better Auth. It works on the production address, on localhost, and on previews by way of production (see "Preview deployments" in README.md).

## Rules

- Never push to `main` directly. Work on a branch, open a pull request, and check its Vercel preview before merging.
- Ask before pushing anything.
- Run `npm run typecheck` and `npm test` before committing. Add or update tests when behavior changes. The database tests are skipped unless `TEST_DATABASE_URL` is set; never point it at Neon, because they delete everything.
- Stay on free tiers. Don't add or turn on anything that costs money.
- Never print or commit secrets. That includes `.env`, connection strings and environment variable values from Vercel or Neon.
- Change tables only by adding a file to `migrations/`. Never edit one that is on `main`. See "Changing the database" in README.md.
- In `lib/questions.ts`, only add questions to the end. The database saves each question's position, so never remove, reorder or replace one. It also saves which option was picked by position, so keep each question's options in order, with the right one first. Fixing the wording is fine.
