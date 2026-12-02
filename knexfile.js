require('dotenv').config();
const { readFileSync } = require('node:fs');
const path = require('node:path');
const supabaseUrl = process.env.SUPABASE_DB_URL?.trim();

function supabaseConnection() {
  let url;
  try {
    url = new URL(supabaseUrl);
  } catch {
    throw new Error('SUPABASE_DB_URL must be a PostgreSQL connection URL.');
  }
  if (!url.hostname || !['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error('SUPABASE_DB_URL must be a PostgreSQL connection URL.');
  }
  return {
    host: url.hostname,
    port: url.port || 5432,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.slice(1)),
    ssl: { ca: readFileSync(path.join(__dirname, 'supabase-ca.crt'), 'utf8'), rejectUnauthorized: true },
  };
}

const connection = supabaseUrl ? supabaseConnection() : {
  host: process.env.DB_HOST,
  port: process.env.DB_PORT,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: true },
};

module.exports = {
  client: 'pg',
  connection: { ...connection, connectionTimeoutMillis: 5000 },
  acquireConnectionTimeout: 10000,
  ...(supabaseUrl ? { searchPath: ['srca'], migrations: { schemaName: 'srca' } } : {}),
};
