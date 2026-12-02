const nodemailer = require('nodemailer');

async function deliverNext(db, send, siteUrl) {
  return db.transaction(async trx => {
    const mail = await trx('crm_mail').where('next_attempt_at', '<=', trx.fn.now())
      .orderBy('next_attempt_at').orderBy('id').forUpdate().skipLocked().first();
    if (!mail) return false;
    const assignment = mail.kind === 'assignment';
    try {
      await send({
        to: { address: mail.recipient, name: '' },
        subject: assignment ? 'An SRCA CRM record was assigned to you' : 'SRCA received your inquiry',
        text: assignment
          ? `A record was assigned to you. Sign in to view it:\n${new URL('/crm/records/' + mail.inquiry_id, siteUrl)}`
          : 'Thank you for contacting Solomon Rise & Care Association. We received your inquiry and a staff member will review it.',
      });
      await trx('crm_mail').where({ id: mail.id }).del();
    } catch (error) {
      const delayMinutes = Math.min(360, 2 ** Math.min(mail.attempts, 9));
      await trx('crm_mail').where({ id: mail.id }).update({
        attempts: mail.attempts + 1,
        next_attempt_at: trx.raw("now() + ? * interval '1 minute'", [delayMinutes]),
      });
      console.error('CRM email delivery failed:', error.code || error.name);
    }
    return true;
  });
}

function startCrmMail(db, env = process.env) {
  if (!env.CRM_SMTP_URL || !env.CRM_MAIL_FROM || !env.CRM_SITE_URL) {
    console.log('CRM mail is queued until CRM_SMTP_URL, CRM_MAIL_FROM, and CRM_SITE_URL are configured.');
    return;
  }
  const siteUrl = new URL(env.CRM_SITE_URL);
  if (!['http:', 'https:'].includes(siteUrl.protocol)) throw new Error('CRM_SITE_URL must be an HTTP(S) URL.');
  const transport = nodemailer.createTransport(env.CRM_SMTP_URL, {
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000, requireTLS: true,
  });
  let running = false;
  async function drain() {
    if (running) return;
    running = true;
    try {
      for (let i = 0; i < 20 && await deliverNext(db, message => transport.sendMail({
        from: env.CRM_MAIL_FROM, ...message,
      }), siteUrl); i += 1) {
        // Drain queued messages in bounded batches.
      }
    } catch (error) {
      console.error('CRM mail queue unavailable:', error.code || error.name);
    } finally {
      running = false;
    }
  }
  const timer = setInterval(drain, 15000);
  timer.unref();
  void drain();
}

module.exports = { startCrmMail, deliverNext };
