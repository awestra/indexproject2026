# SRCA staff access

Staff sign in with an email, password, and a six-digit code from a time-based authenticator app. Admins can access all dashboard sections and administrative tools. Editors can access contacts and inquiries, site management, and consent. Viewers can access the read-only site management section.

## Set up a database-backed environment

1. Set `SUPABASE_DB_URL` to the Supabase PostgreSQL session pooler URL in the environment or ignored `.env` file. The app and migration command use the private `srca` schema on Supabase. To switch back to Amazon RDS, unset `SUPABASE_DB_URL` and set `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, and `DB_NAME`. For RDS TLS, set `NODE_EXTRA_CA_CERTS` to the Amazon RDS CA bundle before starting Node. Set `DB_SSL=false` only for a local PostgreSQL instance without TLS.
2. Generate `STAFF_MFA_KEY` once and save the output as its value in the environment or ignored `.env` file. Use the same key for the website and provisioning commands in that environment. Keep the key backed up securely, since a different key cannot decrypt existing enrollment records.

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   npm.cmd run db:migrate
   ```

   The migration keeps existing admin roles, maps legacy members to viewers, and requires existing accounts to enroll before their next sign-in.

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

Run `npm.cmd run db:migrate` before starting the updated database-backed app. Existing inquiries start in **New**. Repeat public submissions share the contact with that email and preserve contact details edited by staff. The form limits submissions to 20 attempts per IP per five minutes per process and three accepted inquiries per email per hour in PostgreSQL.

After sending a reply, use **Log reply and save follow-up** on the CRM record. The action records who replied and when, sets the optional follow-up date, and moves a New record to Contacted. **My follow-ups** lists overdue replies and due follow-ups assigned to the signed-in staff member. Admins also have an **Unassigned inquiries** queue. Open records are flagged after five full Monday–Friday days in Solomon Islands time. The automated receipt does not count as a staff response.

The contact timeline combines inquiries, notes, replies, and logged owner or relationship changes. Previously recorded first replies appear without a staff attribution. The monthly summary counts submitted inquiries and their pillars, first-time Partner/Donor transitions logged after the migration, and elapsed hours to first reply for inquiries received in that month.

Set `CRM_SMTP_URL` to the SMTP connection URL, `CRM_MAIL_FROM` to the verified sender address, and `CRM_SITE_URL` to the website origin. The app queues a receipt for each accepted public inquiry and a notification when the owner changes. Messages wait in PostgreSQL until mail is configured, and the running app retries failed deliveries.

## Site management and consent

Open **Site management** from the staff dashboard. Editors and admins can edit the public sections, add results and business profiles, and create stories or upload photos. Save a draft, preview it, and publish it when ready. You can restore a previous version as a new draft. Viewers have read-only access and can see published versions of consent-sensitive items.

For a story or photo, open **Manage consent**, record who gave permission and when, and verify that it covers that draft. When children appear in a photo, record guardian consent and verify coverage for every child shown. After consent is recorded, return to the content item and publish it. The migration loads the previous gallery photos as drafts so staff can document their consent before publication.

**Withdraw item** removes the story or photo from the public site immediately. It also disables the public photo URL and removes that photo from linked business profiles and stories. Re-publication requires fresh consent. Changing or restoring the content creates a new draft version that requires its own consent.

Run `npm.cmd run db:migrate` before using the database-backed site management pages. To try the workflow without changing public content, use `npm.cmd run demo`. Demo changes reset on restart.

## Supabase Auth accounts

For deployments with the `srca_setup.sql` users schema installed, public registration and login use Supabase Auth. Configure the Supabase Auth environment settings in the example file, together with a stable production session secret of at least 32 bytes. A Supabase Auth UUID links the identity to `srca.users`. Applicant accounts can sign in after registration. Staff accounts also require the app authenticator enrollment. Keep the Supabase secret key on the server.

Provision Auth identities with `npm run staff:add -- "First" "Last" staff@example.org Admin`. Existing Auth staff can be enrolled with the `--enroll-existing` command above. Legacy app-managed staff accounts can still use their existing passwords and authenticators when there is no linked Supabase Auth profile. On Supabase, the migration command uses the private schema for CRM and site management and preserves the existing public impact map, field report, and session tables and migration history.

### Impact map

Run `npm run demo` and open `/impact-map/` to try the map with two labeled sample locations. The list works without loading Leaflet or map tiles. Select **Load map** to fetch the map assets and **List view** to return.

For deployment, run `npm run db:migrate` against the Supabase database. The map reads `impact_locations` through `GET /api/impact-locations`. This table is the public projection for reviewed field reports. Staff can sign in and select **Sync reports** in the field app queue. A report arrives as pending and can be reviewed by an admin at `/admin/field-reports`. Enter public-facing details and confirm the recorded GPS is cleared for publication. Approval creates the public map pin in the same database transaction. Populate `approved_at` only after staff approval and set `withdrawn_at` to remove the location from the feed. Keep private field notes and beneficiary locations out of this table.

An image is shown on marker selection only if the record has current photo consent, no photo withdrawal, alt text, and an approved local image path under `/images/`. Use a dedicated publishable copy. On withdrawal, remove the public file as well as setting `photo_withdrawn_at`. Field photos and consent remain local in this release. The sync workflow sends report details only and requires an explicit tap while online.
