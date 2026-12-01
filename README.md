# SRCA login

Accounts are stored in PostgreSQL. Administrators land on the admin dashboard. Members return to the home page and can sign out from Profile in the top navigation. Accounts created before roles were added retain their staff privileges as administrators.

1. Set `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, and `DB_NAME` in your environment or in the ignored `.env` file. The database connection uses verified TLS with the AWS RDS root CA bundle in `certs/rds-global-bundle.pem`. Set `DB_SSL_CA` to a different CA bundle path if needed. Set `DB_SSL=false` only for a local PostgreSQL instance without TLS.
2. From PowerShell, create an account with an explicit role, either admin or member. Replace the example email with the user's email. The command creates or upgrades the `staff_accounts` table if needed, so use a database user with permission to do that.

   ```powershell
   $env:STAFF_PASSWORD = [System.Net.NetworkCredential]::new('', (Read-Host 'Staff password' -AsSecureString)).Password
   try { npm.cmd run staff:add -- staff@example.com admin }
   finally { Remove-Item Env:STAFF_PASSWORD }
   ```

3. Run `npm.cmd start` and open [Log in](http://localhost:3000/login). After signing in, use **Check database connection** in the admin dashboard to verify the live connection.

For local database setup checks, open `http://localhost:3000/login` and choose **Create a local test account**. This form writes an account with the `member` role to PostgreSQL. It is available only from a loopback connection during non-production runs; public registration is not enabled. The form requires a valid email and a password of at least 12 characters. A successful confirmation verifies the account insert worked.

Run `npm.cmd test` to verify access control and the sign-in and sign-out flow using a simulated database. Sessions are stored in memory and end when the server restarts. For HTTPS hosting, set `NODE_ENV=production` and a strong `SESSION_SECRET`. If HTTPS terminates at a trusted reverse proxy, configure `TRUST_PROXY_HOPS` to match the deployment.
