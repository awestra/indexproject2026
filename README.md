# SRCA public site and login

The login and account count use the agreed PostgreSQL `srca.users` table. The login accepts active accounts with a valid password hash and one of the schema's access roles (`Admin`, `Editor`, `Viewer`, or `Applicant`). New local test accounts use the `Applicant` role and `Student` user type. There is no public self-registration yet.

## Database setup

Set `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, and `DB_NAME` in your environment or ignored `.env` file. Connections use verified TLS with the AWS RDS root CA bundle in `certs/rds-global-bundle.pem`. Set `DB_SSL_CA` for a different bundle path. Set `DB_SSL=false` only for a local PostgreSQL instance without TLS.

The app's database user needs `USAGE` on schema `srca`, appropriate `SELECT`/`INSERT` access to `srca.users`, and sequence access for inserts. The SQL setup file documents example grants. `srca.users` has audit triggers; account creation sets the required actor to the reserved `system@srca.invalid` audit user created by the setup script. The app does not create or alter database tables.

## Run the site

```sh
npm start
```

Open [http://localhost:3000](http://localhost:3000). For a local database write check, open [http://localhost:3000/login](http://localhost:3000/login) and choose **Create a local test account**. It asks for a name, email, and password, writes to `srca.users`, and can then be used to log in. The form only works from a loopback connection during non-production runs; it is disabled in production.

## Provision an account

Use the `staff:add` command to create an account directly in `srca.users`. Choose an explicit role. `Admin`, `Editor`, and `Viewer` accounts use the `SRCA Staff` user type; `Applicant` accounts use `Student`.

```sh
read -s "STAFF_PASSWORD?Password (12–256 characters): "
export STAFF_PASSWORD
npm run staff:add -- "First" "Last" staff@example.org Admin
unset STAFF_PASSWORD
```

Use `npm run demo` for a database-free local preview. Sessions are stored in memory and end when the server restarts. For HTTPS hosting, set `NODE_ENV=production` and a strong `SESSION_SECRET`. If HTTPS terminates at a trusted reverse proxy, configure `TRUST_PROXY_HOPS` to match the deployment.

### Test login and field review with local PostgreSQL

Run these commands from the repository root with Docker running. The account fixture is for a fresh test database and omits the production audit triggers and grants.

```sh
docker run --name srca-local-verification -d -p 127.0.0.1:55432:5432 \
  -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=srca_local postgres:17
docker exec srca-local-verification pg_isready -U postgres -d srca_local
docker exec -i srca-local-verification psql -v ON_ERROR_STOP=1 -U postgres -d srca_local < test/fixtures/local-accounts.sql
export DB_HOST=127.0.0.1 DB_PORT=55432 DB_USER=postgres DB_NAME=srca_local DB_SSL=false
npm run db:migrate
```

Once PostgreSQL accepts connections and the migrations finish, use the account provisioning command above to create a local Admin. Run `HOST=127.0.0.1 npm start`, sign in at `http://localhost:3000/login`, and submit a test report from `/field/` using **Sync reports**. Verify that it appears at `/admin/field-reports`.

For Android emulators, run `adb -s emulator-5554 reverse tcp:3000 tcp:3000` and open `http://localhost:3000/login` in Chrome. The production hostname and localhost have separate browser storage. Use a test report on localhost and keep any existing report queued under its original hostname.

### Impact map

Run `npm run demo` and open `/impact-map/` to try the map with two labeled sample locations. The list works without loading Leaflet or map tiles. Select **Load map** to fetch the map assets and **List view** to return.

For deployment, run `npm run db:migrate` against the inquiry database. The map reads `impact_locations` through `GET /api/impact-locations`. This table is the public projection for reviewed field reports. Staff can sign in and select **Sync reports** in the field app queue. A report arrives as pending and can be reviewed by an admin at `/admin/field-reports`. Enter public-facing details and confirm the recorded GPS is cleared for publication. Approval creates the public map pin in the same database transaction. Populate `approved_at` only after staff approval and set `withdrawn_at` to remove the location from the feed. Keep private field notes and beneficiary locations out of this table.

An image is shown on marker selection only if the record has current photo consent, no photo withdrawal, alt text, and an approved local image path under `/images/`. Use a dedicated publishable copy. On withdrawal, remove the public file as well as setting `photo_withdrawn_at`. Field photos and consent remain local in this release. The sync workflow sends report details only and requires an explicit tap while online.
