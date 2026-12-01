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
