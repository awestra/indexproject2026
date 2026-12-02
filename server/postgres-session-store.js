const session = require('express-session');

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
    this.tableQuery().insert({ sid, sess: JSON.stringify(sess), expire })
      .onConflict('sid').merge(['sess', 'expire'])
      .then(() => {
        this.cleanupExpired();
        callback(null);
      }).catch(callback);
  }

  touch(sid, sess, callback = () => {}) {
    const expire = sess.cookie?.expires ? new Date(sess.cookie.expires) : new Date(Date.now() + 8 * 60 * 60 * 1000);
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
