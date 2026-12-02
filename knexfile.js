require('dotenv').config();
if (!process.env.SUPABASE_DB_URL) {
  throw new Error('Set SUPABASE_DB_URL to your Supabase PostgreSQL connection string before running migrations.');
}

module.exports = {
  client: 'pg',
  connection: {
    connectionString: process.env.SUPABASE_DB_URL,
    ssl: require('./server/database-ssl')()
  }
};
