# Solomon Rise & Care Association

SR&C’s website, staff dashboard, and offline Field App connect field reporting with public impact reporting and supporter follow-up. Built for Solomon Rise & Care Association by BYU INTEX Group 3-10.

**[Public website](https://adriawestra.link/)** · **[Field App](https://adriawestra.link/field/)** · **[Staff sign-in](https://adriawestra.link/login)**

## What’s included

| Area | What it does |
| --- | --- |
| Public website | Introduces SR&C’s work, projects, and local businesses. Visitors can explore the Impact Map, read the Accountability page, and send an inquiry through Get Involved. |
| University project board | Shows open opportunities and accepts student applications. Staff review proposals, track milestones and progress reports, and record funding decisions. The site records funding releases without moving money. |
| Staff dashboard | Provides role-based access to Contacts & inquiries, site management, consent, application review, and field-report review. |
| Field App | Records project visits and business metrics, with GPS, photos, and consent. Drafts can be saved on the device offline and synced for staff review when connectivity returns. |
| AI review | Offers inquiry triage, editable reply drafts, and source-linked donor updates. Staff review and approve drafts before downloading them. Messages are sent manually. |

## Run locally

Use Node.js 22 and npm. From the repository root:

```sh
git clone https://github.com/awestra/indexproject2026.git
cd indexproject2026
npm ci
npm run demo
```

Open [localhost:3000](http://localhost:3000). Select **Demo admin** to explore the dashboard with sample data. The terminal prints demo credentials if you want to try the sign-in flow. Demo changes reset when the server restarts. Use the database-backed mode to test persistent field sync and publishing.

If port 3000 is occupied, set `PORT` in your shell or local `.env` and open the corresponding localhost URL.

## Run with PostgreSQL

The repository’s current configuration targets AWS RDS PostgreSQL. Normal application tables use the `srca` schema. Legacy field reports, impact locations, and web sessions use an explicit `public` connection.

1. Copy [`.env.example`](.env.example) to `.env` and fill in the settings below.
2. Confirm that the target database already has the `srca.users` base schema and its system audit user. The database operator needs the permissions required for migrations, application tables, and the existing user audit triggers.
3. Review the migrations and run them against the intended database before starting the app.

```sh
npm run db:migrate
npm start
```

| Settings | Purpose |
| --- | --- |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | PostgreSQL connection. `DB_PORT` defaults to 5432. |
| `DB_SSL_CA` | Optional path to a trusted RDS CA bundle. Keep TLS certificate verification enabled for hosted databases. Use `DB_SSL=false` only for local PostgreSQL without TLS. |
| `SESSION_SECRET` | Stable production session secret generated from at least 32 random bytes. |
| `STAFF_MFA_KEY` | Stable key for encrypting authenticator enrollments. Use the same value for the app and staff provisioning in each environment. Back it up securely. |
| `NODE_ENV`, `PORT`, `TRUST_PROXY_HOPS` | Runtime settings. Set production mode for HTTPS hosting and configure proxy hops to match the trusted reverse proxy, if used. |
| `MAILGUN_API_KEY`, `MAILGUN_DOMAIN`, `MAILGUN_BASE_URL`, `MAILGUN_FROM_EMAIL` | Optional inquiry acknowledgments. A sandbox domain can send only to verified recipients. |
| `CRM_SMTP_URL`, `CRM_MAIL_FROM`, `CRM_SITE_URL` | Optional CRM assignment email settings. The site origin lets assignment emails include direct links. |
| `GEMINI_API_KEY` | Optional server-side Gemini access. Local suggestions work without it. |

Generate separate random values for the session secret and MFA key by running this command once for each:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Keep production configuration outside source control. Use a separate database for development and rehearsals.

## Staff accounts

Staff sign in with an email address, password, and time-based authenticator code. In **User accounts**, admins manage roles and account status. Admins handle publishing approvals and record administration. Editors can work with content, inquiries, and review workflows within their permissions. Viewers have read-only access to site management. Public user accounts can access applicant workflows.

To provision a staff account, set `STAFF_PASSWORD` privately in your shell, then run:

```sh
npm run staff:add -- staff@example.com admin
```

Replace the example email and choose `admin`, `editor`, or `viewer`. Clear `STAFF_PASSWORD` afterward. Share the authenticator setup QR or key privately with the account holder. Existing staff can use `--enroll-existing`; an authorized maintainer can use `--reset-mfa` after verifying the account holder’s identity. To provision an existing active profile with a temporary password, use `npm run staff:add -- person@example.org --provision-profile`. Self-service password recovery is outside the current workflow.

## Common workflows

### Inquiry → follow-up

1. A supporter submits the public inquiry form. The inquiry is saved before the app attempts an email acknowledgment.
2. In **Contacts & inquiries**, staff review the inquiry and assign an owner. An assignment notification can be sent when email is configured.
3. In **AI review**, open the **Reply draft**. Edit the reply and expand **Inquiry details** to review or change the suggested classification and owner. Add a reason if you change inquiry details, confirm you reviewed the draft, and select **Approve**. Use **Download reply**, send it through the normal email workflow, then select **Log reply and save follow-up** in **Contacts & inquiries**.

### Field report → public impact

1. Open [the Field App](https://adriawestra.link/field/) while online to load it before working offline. Choose **Project visit** or **Business metrics**, add results, and attach GPS or a photo as appropriate. Record and confirm consent before saving a photo.
2. Save the report on the device. When online, open **View queue**, select **Sign in to sync reports** if prompted, then check the sync status. Select **Sync reports** if it is still queued. The app also attempts sync on reconnect. Keep queued entries on the device until the server confirms receipt.
3. An admin opens **Field reports** and checks the submission. Publishing a map location requires GPS, a published project or business to link it to, and explicit location clearance. Field attachments are available in private staff review.
4. The Impact Map shows eligible published locations. Accountability totals use approved, active field reports. People-served numbers are counts reported across visits and may include repeat participants.

To remove a test submission from active use, open **Field reports → All reports and archived reports**, select the record, and use **Archive record**. Archiving also withdraws the linked public map location and removes the report from approved totals. See [record management](docs/admin-record-management.md).

### Update public content

In **Site management**, save changes as a draft, preview them, and publish when ready. For a story or photo, record consent for the version being published, including guardian consent where required. Withdraw an item if consent changes. Republishing a withdrawn item requires fresh approval and consent where applicable.

## Architecture and repository layout

Node.js and Express serve the public pages, staff workflows, and Field App API. EJS and browser JavaScript render the interface. Knex connects the app to PostgreSQL. The Field App is a progressive web app that uses a service worker and IndexedDB for offline operation. The site uses OpenStreetMap for the interactive map, with a locations list available if tiles fail to load.

| Path | Contents |
| --- | --- |
| [`index.js`](index.js) | Server entry point and route wiring |
| [`server/`](server/) | Authentication, CRM, admin workflows, field reporting, and integration logic |
| [`field/`](field/) | Field App interface, local queue, and PWA assets |
| [`impact-map/`](impact-map/) | Interactive map and locations list |
| [`migrations/`](migrations/) | PostgreSQL schema changes |
| [`test/`](test/) | Automated tests |
| [`docs/`](docs/) | Record management, AI behavior, and evaluation documentation |

The browser-based Field App is maintained in this repository. Native wrapper signing, Google Play and TestFlight distribution, and release credentials are separate from the website setup.

## Testing and deployment handoff

```sh
npm test
npm run ai:evaluate
```

`npm test` runs the Node test suite. `npm run ai:evaluate` reproduces the inquiry evaluation described in the [AI accuracy report](docs/ai-accuracy-report.md). See [AI features](docs/ai-features.md) for data handling, optional Gemini behavior, and approval requirements.

Before a release, use a staging environment to verify staff MFA, inquiry submission and delivery, offline report sync with a photo, approval and archive behavior, and the public map and totals. For production, record the deployed commit and confirm the hosting account, database backups, domain/DNS owner, mail configuration, and recovery contacts. Confirm the current deployment procedure with the hosting owner before applying migrations or restarting the live service.

## Project team

- **Aaron Conlin** — Public website and visitor experience
- **Adria Westra** — Database and data workflows
- **Jake Gardanier** — Field App and mobile workflow
- **Taylor Kim** — Admin dashboard and AI workflows

## Staff handoff

- [Admin guide](docs/admin-guide.md)
- [Operations runbook](docs/runbook.md)
