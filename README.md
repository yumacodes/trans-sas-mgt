# Trans Sas Management

Internal business management system for a medical equipment company: clients, stock, proformas, tender price schedules, acceptance letters, expenses and company administration.

## Architecture

A pnpm monorepo:

| Path | What it is |
| --- | --- |
| `apps/web` | React, Vite and TypeScript frontend |
| `apps/api` | Express and Prisma API. The only code that talks to the database |
| `packages/shared` | Validation schemas, types, permissions and money calculations used by both |

Trust boundaries:

- The browser holds only the Supabase URL and anon key. It signs in with Supabase Auth and sends the session token to the API.
- The API verifies that token on every request and enforces permissions and branch access itself.
- Prisma connects with a privileged database role that bypasses Row Level Security, so RLS is not relied on for authorisation. It is enabled on tables to block direct access through the Supabase client.
- Files live in a private Supabase Storage bucket and are served through short-lived signed links issued by the API.

### Branch data

| Record | Scope |
| --- | --- |
| Proformas, tenders, acceptance letters | Belong to one branch |
| Clients, expenses | Belong to a branch, or company-wide when no branch is set |
| Stock balances and movements | Per branch |
| Stock catalogue, company profile, roles | Shared |

Users holding `branches.all_access` see every branch. Everyone else sees only the branches they are assigned to.

### Public website

The company website ([trans-sas-main](../trans-sas-main)) talks to the API through `/api/v1/public` only, with no session:

| Route | What it does |
| --- | --- |
| `GET /public/products`, `GET /public/products/:sku` | Stock items marked **Show on website** that are active and approved. No prices, costs or stock. |
| `POST /public/requests` | A customer's product request. Becomes a draft proforma (`source = website`, no staff author) priced from Stock Items, and notifies `proformas.manage` holders. |
| `POST /public/enquiries` | Stores a full contact message in the staff inbox and notifies `proformas.manage` holders. A replay returns the same reference. |

Only origins listed in `WEBSITE_ORIGINS` may call these routes from a browser, and they may call nothing else. A request carries a one-time `submissionKey`, so a resend returns the original reference instead of a second proforma.

Set the receiving branch for website quotes under **Admin → Company Profile**. The oldest active branch is used when the setting is empty or the selected branch is inactive. Contact enquiries appear under **Website Requests → Contact enquiries**. [Preview deployment and smoke checks](apps/api/DEPLOY.md#test-both-sites-on-a-preview-branch).

### Social media

The Social Media tab tracks the company's accounts, their posts and videos, and their figures over time (one snapshot per account and per post per day). Staff with the **Social Media** role see only this tab.

| Platform | How figures arrive |
| --- | --- |
| YouTube | Pulled every morning and on **Sync now**, with `YOUTUBE_API_KEY` |
| Facebook Page, Instagram (business or creator) | Pulled the same way, with `META_ACCESS_TOKEN` |
| TikTok, X, LinkedIn | Recorded by hand (no free API for these figures) |

**YouTube key (free):** Google Cloud console → create a project → APIs & Services → Library → enable *YouTube Data API v3* → Credentials → Create API key → restrict it to that API. Its free quota (10,000 units a day) is far more than a daily pull uses.

**Meta token (free):** the Instagram account must be a Business or Creator account linked to the Facebook Page. At developers.facebook.com create a *Business* app, add your Page, and in Business Settings → System users create a system user with access to the Page, then generate a token with `pages_show_list`, `pages_read_engagement`, `instagram_basic` and `instagram_manage_insights`. System-user tokens don't expire; a normal user token lasts 60 days and must be renewed.

Set both on the `trans-sas-mgt-api` project in Vercel (and in `.env` locally), then redeploy. Without them, those accounts show a clear "not connected" message and can still be recorded by hand.

## Requirements

- Node.js 22 or newer
- pnpm 11.9.0 (`npm install -g pnpm@11.9.0`)
- A Supabase project

## Setup

```sh
git clone https://github.com/yumacodes/trans-sas-mgt.git
cd trans-sas-mgt
pnpm install
cp .env.example .env
```

Fill in `.env`; each value's location in the Supabase dashboard is described in `.env.example`. There is one `.env`, at the repository root. Never commit it. Only `VITE_` variables reach the browser, so never give a secret that prefix.

Supabase needs:

- **Auth:** email sign-in enabled. There is no public registration; administrators create users.
- **Storage:** a private bucket named as in `SUPABASE_STORAGE_BUCKET`.
- **Database:** `DATABASE_URL` is the transaction pooler (port 6543), used by the running API. `DIRECT_URL` is the session pooler (port 5432), used for migrations. Some networks block port 5432.

Then:

```sh
pnpm db:deploy   # apply migrations
pnpm db:seed     # permissions and roles; add --demo for sample records marked [DEMO]
pnpm dev         # web on http://localhost:5173, API on port 4000
```

## Initial administrator

Run `pnpm db:seed` to load the permissions and roles, then `pnpm --filter api bootstrap:admin`; see `apps/api/scripts/bootstrap-admin.ts` for its inputs. Never add a public route that grants privileged access.

## Commands

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Run web and API together |
| `pnpm test` | Run all tests |
| `pnpm typecheck` | Type-check every package |
| `pnpm lint` | Lint |
| `pnpm build` | Production build |
| `pnpm db:migrate` | Create a migration during development |
| `pnpm db:deploy` | Apply migrations |

GitHub Actions runs typecheck, lint, tests and build on every push to `main`.

## Deployment

Two Vercel projects deploy from this repository:

- `trans-sas-mgt`: the web app, root directory `apps/web`.
- `trans-sas-mgt-api`: the API, root directory `apps/api`.

To deploy the API by hand, run `vercel deploy --prod` from the **repository root**. Running it inside `apps/api` deploys to the wrong project.

Apply database migrations before deploying code that depends on them.

## Troubleshooting

- **`EPERM ... query_engine` during install or `prisma generate` on Windows:** a running dev server has the Prisma engine locked. Stop `pnpm dev` and retry.
- **`P1001` when migrating:** your network is blocking port 5432. Try another network.
- **"Couldn't load this information" after a schema change:** the API is running older code or the migration hasn't been applied.
- **Documents print `[DEMO]` in the letterhead:** update Admin > Company Profile.
