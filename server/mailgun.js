const path = require('node:path');
const { readFile } = require('node:fs/promises');

// Escape inquiry-provided values before inserting them into receipt HTML.
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

// Validate deployment email settings before creating a provider request;
// endpoint restrictions keep credentials on supported Mailgun HTTPS hosts.
function mailgunSettings() {
  const apiKey = process.env.MAILGUN_API_KEY;
  const domain = String(process.env.MAILGUN_DOMAIN || '').trim().toLowerCase();
  const baseUrl = String(process.env.MAILGUN_BASE_URL || 'https://api.mailgun.net').trim();
  if (!apiKey || !domain) return null;

  const validDomain = domain.length <= 253 && domain.split('.').every(label =>
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
  if (!validDomain) {
    const error = new Error('Mailgun domain configuration is invalid.');
    error.code = 'MAILGUN_INVALID_DOMAIN';
    throw error;
  }

  let endpoint;
  try { endpoint = new URL(baseUrl); }
  catch {
    const error = new Error('Mailgun API endpoint configuration is invalid.');
    error.code = 'MAILGUN_INVALID_ENDPOINT';
    throw error;
  }
  if (endpoint.protocol !== 'https:' || !['api.mailgun.net', 'api.eu.mailgun.net'].includes(endpoint.hostname) || endpoint.username || endpoint.password) {
    const error = new Error('Mailgun API endpoint must use a supported HTTPS Mailgun endpoint.');
    error.code = 'MAILGUN_INVALID_ENDPOINT';
    throw error;
  }

  return {
    apiKey,
    domain,
    endpoint: `${endpoint.origin}/v3/${encodeURIComponent(domain)}/messages`,
    from: String(process.env.MAILGUN_FROM_EMAIL || `SR&C <postmaster@${domain}>`).trim(),
  };
}

// Send the submitter a sanitized receipt with a stable inquiry reference.
async function sendInquiryReceipt(inquiry) {
  const settings = mailgunSettings();
  if (!settings) return 'not_configured';

  const name = [inquiry.firstName, inquiry.lastName].filter(Boolean).join(' ').trim();
  const greeting = name || 'there';
  const interests = Array.isArray(inquiry.interests) ? inquiry.interests.join(', ') : '';
  const fields = [
    ['Name', name],
    ['Email', inquiry.email],
    ['Phone', inquiry.phone || 'Not provided'],
    ['Region', inquiry.region],
    ['Support type', inquiry.supportType],
    ['Areas of interest', interests],
  ];
  if (inquiry.donorInterest) fields.push(['Giving interest', inquiry.donorInterest]);
  if (inquiry.university) fields.push(['University or institution', inquiry.university]);
  if (inquiry.universityRole) fields.push(['Role or collaboration area', inquiry.universityRole]);
  const inquiryNumber = String(inquiry.inquiryNumber || '');
  const message = String(inquiry.message || '');
  const detailsText = fields.map(([label, value]) => `${label}: ${value || 'Not provided'}`).join('\n');
  const detailsHtml = fields.map(([label, value]) => `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value || 'Not provided')}</dd>`).join('');
  const logo = await readFile(path.join(__dirname, '..', 'images', 'srca-logo.png'));
  const form = new FormData();
  form.set('from', settings.from);
  form.set('to', String(inquiry.email || '').trim());
  form.set('subject', `We received your inquiry ${inquiryNumber} - SR&C`);
  form.set('text', `Hello ${greeting},\n\nThank you for contacting Solomon Rise & Care Association. We received your inquiry.\n\nReference number: ${inquiryNumber}\n\nYour submitted details\n${detailsText}\n\nYour message:\n${message}\n\nA member of our team will review your inquiry and follow up as appropriate.\n\nSolomon Rise & Care Association`);
  form.set('html', `<p>Hello ${escapeHtml(greeting)},</p><p>Thank you for contacting Solomon Rise &amp; Care Association. We received your inquiry.</p><p><strong>Reference number: ${escapeHtml(inquiryNumber)}</strong></p><h2>Your submitted details</h2><dl>${detailsHtml}</dl><h2>Your message</h2><p style="white-space:pre-wrap">${escapeHtml(message)}</p><p>A member of our team will review your inquiry and follow up as appropriate.</p><p>Solomon Rise &amp; Care Association</p><img src="cid:srca-logo.png" alt="SR&C logo" width="180" style="display:block;max-width:180px;height:auto;margin-top:16px">`);
  form.set('inline', new Blob([logo], { type: 'image/png' }), 'srca-logo.png');

  const response = await fetch(settings.endpoint, {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`api:${settings.apiKey}`).toString('base64')}` },
    body: form,
  });
  if (!response.ok) {
    const error = new Error('Mailgun rejected the inquiry receipt request.');
    error.code = `MAILGUN_HTTP_${response.status}`;
    throw error;
  }
  return 'sent';
}

// Send plain-text staff mail through the same validated endpoint, without
// taking an arbitrary provider destination from the request.
async function sendStaffNotification({ to, subject, text }) {
  const settings = mailgunSettings();
  if (!settings) throw new Error('Mailgun is not configured.');
  const form = new FormData();
  form.set('from', settings.from);
  form.set('to', typeof to === 'string' ? to : to.address);
  form.set('subject', subject);
  form.set('text', text);
  const response = await fetch(settings.endpoint, {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`api:${settings.apiKey}`).toString('base64')}` },
    body: form,
  });
  if (!response.ok) {
    const error = new Error('Mailgun rejected the staff notification.');
    error.code = `MAILGUN_HTTP_${response.status}`;
    throw error;
  }
}

module.exports = { sendInquiryReceipt, sendStaffNotification };
