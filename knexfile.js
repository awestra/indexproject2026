require('dotenv').config();

// Application queries and migrations use the private SR&C schema by default.
// Legacy tables are accessed through createDatabase(true), which sets an
// explicit public search path.
module.exports = {
  client: 'pg',
  connection: {
    host: process.env.DB_HOST,
    port: process.env.DB_PORT || 5432,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    ssl: require('./server/database-ssl')(),
    connectionTimeoutMillis: 5000,
  },
  acquireConnectionTimeout: 10000,
  searchPath: ['srca'],
  // RDS already tracks the existing migration history in public. Keep that
  // history explicit while the application tables live in srca.
  migrations: { schemaName: 'public' },
};
