# Deploying the API to Vercel

The API runs as a single Vercel serverless function: `api/index.js` exports the Express
app built by `pnpm build` (tsup → `dist/app.js`), and the catch-all rewrite in
`vercel.json` sends every request to it, keeping the original path so `/health` and
`/api/v1/...` reach their normal routes.

## Project settings (set once, not stored in this repo)

| Setting | Value | Why |
| --- | --- | --- |
| Root Directory | `apps/api` | The build runs here; pnpm still installs the whole workspace, so `@tsm/shared` resolves. |
| Framework Preset | *Other* (none) | Vercel's Express preset compiles `src/app.ts` with its own tsc settings and fails on the default imports; the function here is prebuilt instead. |
| Output Directory | `public` | A serverless-only project still needs one. It holds a single placeholder page; the rewrite shadows everything else. |

Deploy from the **workspace root** (`vercel deploy --prod`), not from `apps/api`, so the
upload includes `pnpm-lock.yaml` and `packages/`.

## Environment variables

Set these in the Vercel project (Production), from the values in the root `.env`:

`DATABASE_URL` (transaction pooler, port 6543), `DIRECT_URL`, `SUPABASE_URL`,
`SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, `SUPABASE_STORAGE_BUCKET`,
`CORS_ORIGINS` (the web app's origins), `APP_URL`, `LOG_LEVEL`, `TRUST_PROXY=1`.

Optional: the `SMTP_*` / `MAIL_*` block enables the Communication module and the
confirmation email website customers receive after a request. In production point it at
the `sales@trans-sas.com` Marina mailbox (`smtp.marinahost.app`, port 465). Without it the
app runs normally and that page shows a setup notice.

`MARINA_SIGN_IN_DOMAIN=trans-sas.com` makes staff with a Trans-SAS mailbox sign in with
their Marina mailbox password (checked over IMAP at `imap.marinahost.app:993`). Accounts on
other domains keep their app password. Before turning it on, check that each staff account's
email is the person's real Marina mailbox, or they won't be able to sign in.

`PORT` is ignored on Vercel. Copy values without the surrounding quotes used in `.env`.
Changing a variable only takes effect on the next deployment.

## Limits

Message delivery continues after the response via `waitUntil` (see `src/lib/background.ts`)
and must finish inside the function's `maxDuration` (60s in `vercel.json`). Recipients left
`pending` by a send that was cut short are picked up by the message's Retry action.

## Test both sites on a preview branch

1. Connect the public website, dashboard, and API Vercel projects to their existing Git repositories. Confirm that the test branch is a Preview branch in all three projects.
2. Use a staging Supabase project with its own database, Auth users, and private storage bucket. Set the API project's Preview database and Supabase variables to that project. Apply the management migrations with `pnpm db:deploy` using the staging URLs, then seed permissions and create a staging administrator. Use a test mailbox if testing outgoing email.
3. Set `VITE_API_URL` on both frontend previews to the stable API preview URL plus `/api/v1`. Set the dashboard's `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` to the staging project.
4. In the API Preview environment, set `CORS_ORIGINS` to the dashboard preview origin, `WEBSITE_ORIGINS` to the public website preview origin, and `APP_URL` to the dashboard preview URL. Redeploy after changing variables. Check `/health` and verify mobile browsers can reach the API from the public preview, including in a fresh session if Preview Deployment Protection is enabled.
5. In the dashboard, approve a test stock item, mark it for the website, and choose a receiving branch under **Admin → Company Profile**. On the public preview, find the item and request a quote. Confirm the reference matches one draft in **Website Requests** and that the draft has the configured branch and stock price.
6. Send a test contact message longer than 1,500 characters. Find the complete message in **Website Requests → Contact enquiries**, assign it to yourself, mark it handled, and reopen it. Run the smoke checks with synthetic customer data.
