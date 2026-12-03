const nodemailer = require('nodemailer');
const { sendStaffNotification } = require('./mailgun');

async function deliverNext(db, send, siteUrl) {
  return db.transaction(async trx => {
    const mail = await trx('crm_mail').where('next_attempt_at', '<=', trx.fn.now())
      .orderBy('next_attempt_at').orderBy('id').forUpdate().skipLocked().first();
    if (!mail) return false;
    const assignment = mail.kind === 'assignment';
    try {
      await send({
        to: { address: mail.recipient, name: '' },
        subject: assignment ? 'An SR&C CRM record was assigned to you' : 'SR&C received your inquiry',
        text: assignment
          ? `A record was assigned to you. ${siteUrl ? `Sign in to view it:\n${new URL('/crm/records/' + mail.inquiry_id, siteUrl)}` : `Sign in to the staff CRM to view record #${mail.inquiry_id}.`}`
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
  const smtpConfigured = env.CRM_SMTP_URL && env.CRM_MAIL_FROM;
  if (!smtpConfigured && !(env.MAILGUN_API_KEY && env.MAILGUN_DOMAIN)) {
    console.log('CRM mail is queued until SMTP or Mailgun is configured.');
    return;
  }
  const siteUrl = env.CRM_SITE_URL ? new URL(env.CRM_SITE_URL) : null;
  if (siteUrl && !['http:', 'https:'].includes(siteUrl.protocol)) throw new Error('CRM_SITE_URL must be an HTTP(S) URL.');
  const transport = smtpConfigured && nodemailer.createTransport(env.CRM_SMTP_URL, {
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000, requireTLS: true,
  });
  let running = false;
  async function drain() {
    if (running) return;
    running = true;
    try {
      const send = smtpConfigured ? message => transport.sendMail({ from: env.CRM_MAIL_FROM, ...message }) : sendStaffNotification;
      for (let i = 0; i < 20 && await deliverNext(db, send, siteUrl); i += 1) {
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
