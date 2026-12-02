const session = require('express-session');

// express-session delegates persistence to a Store implementation. This adapter
// keeps the cookie/session API unchanged while storing the serialized session
// document in PostgreSQL, so multiple Node processes can read the same login
// state and a process restart does not log everyone out.
class PostgreSQLSessionStore extends session.Store {
  constructor(knex, table = 'web_sessions') {
    super();
    this.knex = knex;
    this.table = table;
    this.writes = 0;
  }

  tableQuery() {
    return this.knex.withSchema('public').table(this.table);
  }

  cleanupExpired() {
    this.writes += 1;
    // Expired rows are harmless to reads because get() filters them out. Doing
    // cleanup periodically instead of on every response avoids turning routine
    // session writes into an extra DELETE query each time.
    if (this.writes % 100 === 0) {
      this.tableQuery().where('expire', '<=', new Date()).delete()
        .catch(err => console.error('Expired session cleanup failed:', err.code || err.name));
    }
  }

  get(sid, callback) {
    this.tableQuery().select('sess').where({ sid }).andWhere('expire', '>', new Date()).first()
      .then(row => callback(null, row?.sess ?? null)).catch(callback);
  }

  set(sid, sess, callback = () => {}) {
    const expire = sess.cookie?.expires ? new Date(sess.cookie.expires) : new Date(Date.now() + 8 * 60 * 60 * 1000);
    // Session IDs are unique keys. PostgreSQL's upsert handles simultaneous
    // requests that save the same session without creating duplicate rows.
    this.tableQuery().insert({ sid, sess: JSON.stringify(sess), expire })
      .onConflict('sid').merge(['sess', 'expire'])
      .then(() => {
        this.cleanupExpired();
        callback(null);
      }).catch(callback);
  }

  touch(sid, sess, callback = () => {}) {
    const expire = sess.cookie?.expires ? new Date(sess.cookie.expires) : new Date(Date.now() + 8 * 60 * 60 * 1000);
    // A request can extend a session's expiry without rewriting its contents;
    // this is the Store contract express-session uses for rolling cookies.
    this.tableQuery().where({ sid }).update({ expire }).then(() => {
      this.cleanupExpired();
      callback(null);
    }).catch(callback);
  }

  destroy(sid, callback = () => {}) {
    this.tableQuery().where({ sid }).delete().then(() => callback(null)).catch(callback);
  }
}

module.exports = PostgreSQLSessionStore;
