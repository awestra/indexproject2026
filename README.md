# SRCA public site and Supabase accounts

The public site is split into Home, About, Our Work, Impact Map, Our Businesses, Our Projects, Accountability, University Project Board, and Contact. Editors manage approved content and rubric reviews in `/admin`; Admins approve applications and track milestone funding.

## Supabase setup

Copy `.env.example` to `.env` and set:

- `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, and `SUPABASE_JWKS_URL` for server-side Supabase Auth.
- `SUPABASE_DB_URL` for the Supabase PostgreSQL connection string. Use the Session pooler if the direct endpoint cannot be reached from the host.
- `SUPABASE_DB_SSL_CA` if the project requires a custom certificate authority. TLS certificate verification is enabled by default.
- A stable `SESSION_SECRET` with at least 32 random bytes in production.

Never put the Supabase secret key or database connection string in browser code. Supabase Auth creates confirmed accounts; `srca.users.authentication_provider_account_reference` links those identities to SRCA roles. Password-only accounts from the previous database are not accepted by the Supabase login flow.

The `srca.users` base schema and its system audit user must already exist in Supabase. Then apply the app migrations and run the server:

```sh
npm install
npm run db:migrate
npm start
```

The migrations add inquiry, impact-map, field-report, persistent-session, editable-content, and university-board tables, along with starter content for the site. The database role needs schema usage, migration table creation rights, normal read/write access to those tables, and the existing user-table and sequence permissions required by the audit triggers.

## Accounts and roles

Applicants can create an account while applying to an open university problem, or use **Create account** from `/login`. The server confirms the Supabase Auth account and creates an active Applicant / Student profile. Editors manage public content, score applications, and review progress reports. Admins make final application decisions, schedule milestones, and record funding releases. Create staff accounts with:

```sh
read -s "STAFF_PASSWORD?Password (12–256 characters): "
export STAFF_PASSWORD
npm run staff:add -- "First" "Last" staff@example.org Admin
unset STAFF_PASSWORD
```

## Content and workflows

In `/admin`, add content as drafts and publish it once approved. Content types cover page copy, focus pillars, results, stories, business and project profiles, leadership, partners, reports, PR contacts, and open university problems. Use `global`, `about`, and `accountability` as page-copy URL names. Pillars support `detail`, `goals`, `projects`, `stories`, `results`, `photo`, and `photoAlt`. Business profiles support `description`, `peopleEmployed`, `startDate`, `sustainabilityPercent`, and photos. Project profiles use `description` and `startDate`. Reports need an HTTPS URL or local path. Business and project coordinates must be in the Solomon Islands.

Published university problems require a `rubric` JSON array with unique `id` values and each criterion’s `label`, optional `description`, and `maxScore` (1–10). Editors and Admins submit rubric scores. Admins approve or decline applications, create milestones, mark approved work active, and record funding releases after an approved progress report. Releases are recorded for accountability; the site does not send money. Amounts default to SBD, with an editable three-letter currency code.

The impact map shows published business/project profiles with Solomon Islands coordinates and approved, linked field locations. OpenStreetMap supplies the interactive map; the locations list works if map tiles cannot load. Field-app drafts remain on the device until its server sync is enabled.

## Inquiry acknowledgement email

The Contact form saves an inquiry first, then sends an acknowledgement through Mailgun when `MAILGUN_API_KEY` and `MAILGUN_DOMAIN` are configured. Set `MAILGUN_BASE_URL` to the API endpoint for your Mailgun region and optionally set `MAILGUN_FROM_EMAIL`; otherwise, the sender defaults to `SRCA <postmaster@MAILGUN_DOMAIN>`. Keep the API key in the server environment, never browser code. Mailgun sandbox domains can send only to authorized recipients, so add and verify each test recipient in the Mailgun dashboard. A verified sending domain is required to send to general inquiry addresses. If Mailgun is unavailable, the inquiry remains saved and the form reports that the acknowledgement could not be sent. This only sends an acknowledgement; inquiry routing can be added later.

## Run and deployment

Run `npm start` and open [http://localhost:3000](http://localhost:3000). Use `npm run demo` for a database-free local preview; database-backed pages and workflows need the Supabase project configured. The existing deployment workflow still targets AWS Elastic Beanstalk. Moving application hosting to AWS remains a separate later step.

Self-service password recovery and MFA enrollment are not included. Staff accounts with MFA enabled are blocked from signing in until an enrollment flow is available.
