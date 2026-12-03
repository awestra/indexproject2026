# SR&C staff access

Staff sign in with an email, password, and a six-digit code from a time-based authenticator app. Admins can access all dashboard sections and administrative tools. Editors can access contacts and inquiries, site management, and consent. Viewers can access the read-only site management section.

The **Staff access** board lists all user profiles and legacy accounts, with email search and pagination. Only admins can assign Admin, Editor, Viewer, or User. Users can sign in to the public site and applicant workflows, but cannot access the admin dashboard or staff tools. The board displays existing Applicant profiles as User and keeps the database's Applicant role for those accounts. The internal system audit account is excluded.

Run the reviewed database migrations before using this version. New staff assignments still require authenticator enrollment before dashboard sign-in. Changing roles preserves existing passwords and authenticator enrollments, invalidates sessions with outdated roles, and cannot remove the last active enrolled admin.

## Set up a database-backed environment

1. Set `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, and `DB_NAME` for AWS RDS PostgreSQL in the environment or ignored `.env` file. Normal application queries use the `srca` schema. Legacy impact locations, field reports, and web sessions use an explicit `public` connection. TLS certificate verification is enabled by default; optionally set `DB_SSL_CA` to an RDS CA bundle path. Set `DB_SSL=false` only for a local PostgreSQL instance without TLS.
2. Generate `STAFF_MFA_KEY` once and save the output as its value in the environment or ignored `.env` file. Use the same key for the website and provisioning commands in that environment. Keep the key backed up securely, since a different key cannot decrypt existing enrollment records.

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   npm.cmd run db:migrate
   ```

   The migration preserves existing `srca.users` profiles and their email addresses, moves application tables from `public` to `srca` where needed, and adds temporary-password state. It leaves the legacy public tables explicit. Review migration output and schema state before running migrations against a hosted database.

3. Provision a staff account. Replace the example email and choose `admin`, `editor`, or `viewer`.

   ```powershell
   $env:STAFF_PASSWORD = [System.Net.NetworkCredential]::new('', (Read-Host 'Staff password' -AsSecureString)).Password
   try { npm.cmd run staff:add -- staff@example.com admin }
   finally { Remove-Item Env:STAFF_PASSWORD }
   ```

   For an existing account, run `npm.cmd run staff:add -- staff@example.com --enroll-existing`. For a lost authenticator, verify the staff member's identity and run the same command with `--reset-mfa`. For either command, provide `STAFF_PASSWORD` to replace the existing password in the same operation.

4. Give the QR code or setup key privately to the account owner. They can scan the QR code in their authenticator app or add the key manually as a **Time-based** entry labeled with their staff email. Treat both as credentials. Start the site with `npm.cmd start`, open [Log in](http://localhost:3000/login), and enter the password followed by the current code.

For HTTPS hosting, set `NODE_ENV=production` and a strong `SESSION_SECRET`. If HTTPS terminates at a trusted reverse proxy, configure `TRUST_PROXY_HOPS` to match the deployment. Sessions and sign-in rate limits are stored per process. The last accepted authenticator code is tracked in PostgreSQL.

For a local preview, run `npm.cmd run demo` and click **Demo admin** beside **Log in** to open the dashboard directly. To test MFA, use the email and password printed in the terminal and open **Set up the demo authenticator** on the verification page. Run `npm.cmd test` to verify the sign-in flow and role checks.

## Lite CRM

Open **Lite CRM** from the staff dashboard. Admins and editors can manage contacts, records, notes, and additional contacts. Admins can also export the filtered records to CSV and delete main contacts or records. Viewers retain access to site management only. Demo CRM changes are kept in memory for the current run and use sample data.
The public site is split into Home, About, Our Work, Impact Map, Our Businesses, Our Projects, Accountability, University Project Board, and Contact. Staff manage public content, applications, and rubric reviews from **University project board** in the staff dashboard. Admins approve applications and track milestone funding.

## RDS setup

Copy `.env.example` to `.env` and set:

- `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, and `DB_NAME` for the RDS PostgreSQL instance.
- `DB_SSL_CA` optionally points to a trusted RDS certificate authority bundle. TLS certificate verification is enabled by default.
- `STAFF_MFA_KEY` for encrypting staff authenticator secrets.
- A stable `SESSION_SECRET` with at least 32 random bytes in production.

Sign-in and registration use password hashes stored in RDS `staff_accounts`. Profile data and the nine existing profile email addresses remain in `srca.users`; existing profiles are not automatically assigned passwords. An administrator provisions each temporary password from the staff machine and the account owner must replace it at first sign-in. Do not expose database credentials or passwords to browser code.

The `srca.users` base schema and its system audit user must already exist in RDS. Review and apply the app migrations to the intended database, then run the server:

```sh
npm install
npm run db:migrate
npm start
```

The migrations add inquiry, impact-map, field-report, persistent-session, editable-content, and university-board tables, along with starter content for the site. The database role needs schema usage, migration table creation rights, normal read/write access to those tables, and the existing user-table and sequence permissions required by the audit triggers.

## Accounts and roles

Applicants can create an account while applying to an open university problem, or use **Create account** from `/login`. Registration creates an active Applicant / Student profile and an RDS password account. Registration rejects email addresses already present in a profile or sign-in account, so public visitors cannot claim one of the existing profile emails. Editors manage public content, score applications, and review progress reports. Admins make final application decisions, schedule milestones, and record funding releases. Create staff accounts with:

Run `npm.cmd run db:migrate` before starting the updated database-backed app. Existing inquiries start in **New**. Repeat public submissions share the contact with that email and preserve contact details edited by staff. The form limits submissions to 20 attempts per IP per five minutes per process and three accepted inquiries per email per hour in PostgreSQL.

After sending a reply, use **Log reply and save follow-up** on the CRM record. The action records who replied and when, sets the optional follow-up date, and moves a New record to Contacted. **My follow-ups** lists overdue replies and due follow-ups assigned to the signed-in staff member. Admins also have an **Unassigned inquiries** queue. Open records are flagged after five full Monday–Friday days in Solomon Islands time. The automated receipt does not count as a staff response.

The contact timeline combines inquiries, notes, replies, and logged owner or relationship changes. Previously recorded first replies appear without a staff attribution. The monthly summary counts submitted inquiries and their pillars, first-time Partner/Donor transitions logged after the migration, and elapsed hours to first reply for inquiries received in that month.

CRM owner assignments made in the CRM or approved in AI review queue an email to the assigned staff member. Notifications use `CRM_SMTP_URL` and `CRM_MAIL_FROM` if both are configured; otherwise they use the same Mailgun settings as inquiry receipts. Set `CRM_SITE_URL` to the website origin to include a direct link to the record; without it the email gives the record number. New inquiries remain unassigned until staff assign them or approve an AI suggestion.

## Site management and consent

Open **Site management** from the staff dashboard. Editors and admins can edit the public sections, add results and business profiles, and create stories or upload photos. Save a draft, preview it, and publish it when ready. You can restore a previous version as a new draft. Viewers have read-only access and can see published versions of consent-sensitive items.

For a story or photo, open **Manage consent**, record who gave permission and when, and verify that it covers that draft. When children appear in a photo, record guardian consent and verify coverage for every child shown. After consent is recorded, return to the content item and publish it. The migration loads the previous gallery photos as drafts so staff can document their consent before publication.

**Withdraw item** removes the story or photo from the public site immediately. It also disables the public photo URL and removes that photo from linked business profiles and stories. Re-publication requires fresh consent. Changing or restoring the content creates a new draft version that requires its own consent.

Run `npm.cmd run db:migrate` before using the database-backed site management pages. To try the workflow without changing public content, use `npm.cmd run demo`. Demo changes reset on restart.

## Existing profile accounts

To provision an existing active profile, set `STAFF_PASSWORD` to a unique temporary password and run `npm run staff:add -- person@example.org --provision-profile`. The command finds the matching RDS profile, creates or updates its password record, and requires a password change at first sign-in. It does not print the temporary password. Deliver it to the account owner through an approved private channel, then clear `STAFF_PASSWORD` from the shell. Existing profiles and email addresses are retained; no profile password is inferred or reset until an administrator runs this command. Staff roles still require authenticator setup or enrollment.

To bootstrap all active profiles and legacy sign-in accounts, run `npm run staff:add -- --provision-all-profiles` after the RDS schema migrations have been applied. It generates a unique random password per account, requires a change at first sign-in, and prints the one-time email/password list after the database transaction succeeds. Share each password privately and do not save the output in source control or deployment logs. Disabled accounts are not reactivated.
## Content and workflows

In the staff dashboard, open **University project board** to add content as drafts and publish it once approved. Content types cover page copy, focus pillars, results, stories, business and project profiles, leadership, partners, reports, PR contacts, and open university problems. Use `global`, `about`, and `accountability` as page-copy URL names. Pillars support `detail`, `goals`, `projects`, `stories`, `results`, `photo`, and `photoAlt`. Business profiles support `description`, `peopleEmployed`, `startDate`, `sustainabilityPercent`, and photos. Project profiles use `description` and `startDate`. Reports need an HTTPS URL or local path. Business and project coordinates must be in the Solomon Islands.

Published university problems require a `rubric` JSON array with unique `id` values and each criterion’s `label`, optional `description`, and `maxScore` (1–10). Editors and Admins submit rubric scores. Admins approve or decline applications, create milestones, mark approved work active, and record funding releases after an approved progress report. Releases are recorded for accountability; the site does not send money. Amounts default to SBD, with an editable three-letter currency code.

The impact map shows published business/project profiles with Solomon Islands coordinates and approved, linked field locations. OpenStreetMap supplies the interactive map; the locations list works if map tiles cannot load. Field-app drafts remain on the device until its server sync is enabled.

An image is shown on marker selection only if the record has current photo consent, no photo withdrawal, alt text, and an approved local image path under `/images/`. Use a dedicated publishable copy. On withdrawal, remove the public file as well as setting `photo_withdrawn_at`. Field photos and consent remain local in this release. The sync workflow sends report details only and requires an explicit tap while online.
## Inquiry acknowledgement email

The Contact form saves an inquiry first, then sends an acknowledgement through Mailgun when `MAILGUN_API_KEY` and `MAILGUN_DOMAIN` are configured. The email includes the inquiry number, submitted details, message, and SR&C logo. Set `MAILGUN_BASE_URL` to the API endpoint for your Mailgun region and optionally set `MAILGUN_FROM_EMAIL`; otherwise, the sender defaults to `SR&C <postmaster@MAILGUN_DOMAIN>`. Keep the API key in the server environment, never browser code. Mailgun sandbox domains can send only to authorized recipients, so add and verify each test recipient in the Mailgun dashboard. A verified sending domain is required to send to general inquiry addresses. If Mailgun is unavailable, the inquiry remains saved and the form reports that the acknowledgement could not be sent.

## AI review

Administrators also have **Manage records** for user creation/profile corrections, deactivation/reactivation, field report creation and review decisions, application/milestone/report corrections, and archive/restore controls for reviews, Site Management items, and AI drafts. Reasons, revision checks, and change history protect saved data. Run migrations before starting the updated server. See [record management guide](docs/admin-record-management.md) for funding and approval protections.

Admins and editors can use **AI review** for inquiry triage, editable first replies, and source-linked donor updates. Every draft requires human approval before download; sending remains manual. Run `npm.cmd run db:migrate` and optionally set a free-tier `GEMINI_API_KEY` on the server. Local suggestions work without a key. See [service, privacy, costs and fallback behavior](docs/ai-features.md) and the [36-inquiry accuracy evaluation](docs/ai-accuracy-report.md). Reproduce with `npm.cmd run ai:evaluate`.

## Run and deployment

Run `npm start` and open [http://localhost:3000](http://localhost:3000). Use `npm run demo` for a database-free local preview; database-backed pages and workflows need the RDS connection configured. The existing deployment workflow still targets AWS Elastic Beanstalk.

Staff who have not enrolled an app authenticator are taken to setup after their password is verified. Scan the QR code (or enter the time-based setup key), then confirm a six-digit code to finish setup and sign in. The enrollment is saved only after confirmation; existing authenticator enrollments cannot be replaced through this flow. Self-service password recovery is not included. The separate legacy `srca.users.mfa_enabled` flag remains unsupported and blocks sign-in.
