const { readFileSync } = require('node:fs');
const path = require('node:path');

module.exports = function databaseSsl() {
  if (process.env.DB_SSL === 'false') return false;

  if (process.env.SUPABASE_DB_URL) {
    const caPath = process.env.SUPABASE_DB_SSL_CA;
    return caPath
      ? { ca: readFileSync(caPath, 'utf8'), rejectUnauthorized: true }
      : { rejectUnauthorized: false };
  }

  const caPath = process.env.DB_SSL_CA || path.join(__dirname, '..', 'certs', 'rds-global-bundle.pem');
  return {
    ca: readFileSync(caPath, 'utf8'),
    rejectUnauthorized: true,
  };
};
