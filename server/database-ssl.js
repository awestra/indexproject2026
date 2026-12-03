const { readFileSync } = require('node:fs');
const path = require('node:path');

// Build PostgreSQL TLS options from deployment settings. Certificate verification
// remains enabled whenever TLS is used.
module.exports = function databaseSsl() {
  if (process.env.DB_SSL === 'false') return false;
  const caPath = process.env.DB_SSL_CA;
  return {
    ...(caPath ? { ca: readFileSync(path.resolve(caPath), 'utf8') } : {}),
    rejectUnauthorized: true,
  };
};
