# SRCA public site and Supabase accounts

The site uses Supabase Auth for passwords and the current Supabase PostgreSQL project for SRCA data. A Supabase Auth UUID is stored in `srca.users.authentication_provider_account_reference`. Existing password-only accounts from the previous PostgreSQL setup are not imported or accepted for login. Public registration creates a confirmed Supabase Auth account and an active Applicant / Student profile, so users can log in immediately.

## Environment

Set the values in `.env` locally and in the hosting provider's secret manager in production. Never commit `.env` or put `SUPABASE_SECRET_KEY` in browser code.

- `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SECRET_KEY`
- `SUPABASE_JWKS_URL` (the project Auth JWKS endpoint)
- `SUPABASE_DB_URL` (the Supabase PostgreSQL connection string)
- `SUPABASE_DB_SSL_CA` (path to the Supabase database CA certificate, for verified TLS)
- `SESSION_SECRET` with at least 32 random bytes, stable across deploys
- `NODE_ENV=production` and `TRUST_PROXY_HOPS` for the deployed HTTPS proxy

Use the **Session pooler** connection string for this long-running Express server if the direct database endpoint is not reachable from your host. Supabase connections use encrypted TLS; without a CA file, the app does not verify the server certificate. For certificate verification, download the database CA certificate in Supabase's Database settings and set `SUPABASE_DB_SSL_CA` to its local path. Keep the connection string only in `.env` or the host's secret settings. `certs/rds-global-bundle.pem` is not used for Supabase connections.

Public account creation uses the server-side Supabase secret key to confirm new accounts automatically. Keep that key private and out of browser code.

## Database

The agreed `srca_setup.sql` schema must already be installed in Supabase. Run the app migrations against the Supabase database before starting the app:

```sh
npm run db:migrate
```

They create the public inquiry tables, impact-map and field-report tables, and `public.web_sessions`. The runtime database role needs `USAGE` on `srca`, `SELECT`/`INSERT`/`UPDATE` on `srca.users`, `USAGE` on the users identity sequence, and `SELECT`/`INSERT`/`UPDATE`/`DELETE` on the inquiry, field-report, impact-map, and session tables. Account inserts and updates use the schema's audit trigger and reserved system actor.

## Accounts

Use the login page's **Create account** button to register an Applicant. They can log in as soon as account creation succeeds.

Create the initial staff login with an explicit role. This provisions the identity in Supabase Auth and the profile in `srca.users`:

```sh
read -s "STAFF_PASSWORD?Password (12–256 characters): "
export STAFF_PASSWORD
npm run staff:add -- "First" "Last" staff@example.org Admin
unset STAFF_PASSWORD
```

Use `npm run demo` for a database-free local preview. Sessions are stored in memory and end when the server restarts. For HTTPS hosting, set `NODE_ENV=production` and a strong `SESSION_SECRET`. If HTTPS terminates at a trusted reverse proxy, configure `TRUST_PROXY_HOPS` to match the deployment.

### Impact map

Run `npm run demo` and open `/impact-map/` to try the map with two labeled sample locations. The list works without loading Leaflet or map tiles. Select **Load map** to fetch the map assets and **List view** to return.

For deployment, run `npm run db:migrate` against the Supabase database. The map reads `impact_locations` through `GET /api/impact-locations`. This table is the public projection for reviewed field reports. Staff can sign in and select **Sync reports** in the field app queue. A report arrives as pending and can be reviewed by an admin at `/admin/field-reports`. Enter public-facing details and confirm the recorded GPS is cleared for publication. Approval creates the public map pin in the same database transaction. Populate `approved_at` only after staff approval and set `withdrawn_at` to remove the location from the feed. Keep private field notes and beneficiary locations out of this table.

An image is shown on marker selection only if the record has current photo consent, no photo withdrawal, alt text, and an approved local image path under `/images/`. Use a dedicated publishable copy. On withdrawal, remove the public file as well as setting `photo_withdrawn_at`. Field photos and consent remain local in this release. The sync workflow sends report details only and requires an explicit tap while online.

The command prints the new SRCA `user_id`. Account creation and successful login are recorded through the database audit trigger.

## Run locally

```sh
npm start
```

Open [http://localhost:3000](http://localhost:3000). Use `npm run demo` for a database-free preview. Production requires HTTPS, a stable `SESSION_SECRET`, Supabase credentials, and the database connection string.

The account pages currently support account creation and login. A password recovery page and MFA enrollment flow still need to be added before offering full self-service recovery or MFA-protected staff sign-in. The built-in rate limit is per app process; use an edge WAF or shared limiter when running multiple app instances.
