// Migration purpose: Create donor gift records and reporting indexes.
exports.up = async (db) => {
  await db.schema.createTable('donor_gifts', (t) => {
    t.bigIncrements('id').primary();
    t.string('donor_email', 254).notNullable();
    t.date('gift_date').notNullable();
    t.decimal('amount', 14, 2).notNullable();
    t.string('currency', 3).notNullable().defaultTo('USD');
    t.string('pillar', 120);
    t.string('project', 240);
    t.string('recorded_by', 254).notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(db.fn.now());
    t.index(['donor_email', 'gift_date']);
  });
  await db.raw("ALTER TABLE donor_gifts ADD CONSTRAINT donor_gifts_amount_positive CHECK (amount > 0)");
  await db.raw("ALTER TABLE donor_gifts ADD CONSTRAINT donor_gifts_currency_iso CHECK (currency ~ '^[A-Z]{3}$')");
};

exports.down = async (db) => {
  await db.schema.dropTableIfExists('donor_gifts');
};
