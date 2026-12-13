# AMZ Songbook — notes for Claude

- **Keep the web app and the Mac app in step.** Any change to what users see or can do (screens, links, messages,
  features) goes into both: the web app (`npm run web:build`, deployed by Vercel from `main`) and the Mac app
  (Electron; the owner rebuilds and reinstalls it on the Mac). If something truly can only exist on one side
  (e.g. Google sign-in is web only, chord fetching is Mac only), say so in a code comment.
- Commits must be authored as `Vaidas <rojus@yahoo.com>`, or Vercel blocks the deployment.
- Edge functions deploy with `--no-verify-jwt`; tests for their logic are in `test/*Fn.test.ts`.
- The demo account (amz-demo@example.com) mirrors the main account (vaidas@makselis.ca) automatically
  (migration `20261212000000_account_mirror.sql`). Don't edit demo songs directly; edit main.
