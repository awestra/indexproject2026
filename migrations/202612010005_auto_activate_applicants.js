// Migration purpose: Apply the applicant activation rule to eligible existing profiles.
async function setSystemActor(trx) {
  const { rows } = await trx.raw("SELECT set_config('srca.actor_user_id', user_id::text, true) AS actor FROM srca.users WHERE email = 'system@srca.invalid' AND user_type = 'SRCA Staff' AND account_active = false ORDER BY user_id LIMIT 1");
  if (!rows.length) throw new Error('SRCA system audit user is missing.');
}

exports.up = async knex => {
  await knex.transaction(async trx => {
    await setSystemActor(trx);
    await trx.withSchema('srca').table('users')
      .where({ user_type: 'Student', access_role: 'Applicant', account_active: false })
      .update({ account_active: true });
  });
};

exports.down = async knex => {
  await knex.transaction(async trx => {
    await setSystemActor(trx);
    await trx.withSchema('srca').table('users')
      .where({ user_type: 'Student', access_role: 'Applicant', account_active: true })
      .update({ account_active: false });
  });
};
