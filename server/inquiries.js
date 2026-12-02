const regions = ['Solomon Islands', 'Pacific Islands', 'North America', 'Europe', 'Asia', 'Africa', 'South America', 'Other'];
const interests = ['Education', 'Clean water, safe homes & food', 'Jobs & livelihoods', 'General support'];
const supportTypes = ['Donor', 'University', 'Business', 'Volunteer', 'Other'];
const sources = ['home','donate','about','work','impact','involved','next','accountability','contact','login'];
function validate(body = {}) {
  const errors = {};
  const read = (key, max, required = false) => {
    const value = typeof body[key] === 'string' ? body[key].trim() : '';
    if ((required && !value) || value.length > max || value.includes('\0')) errors[key] = 'Enter a valid value.';
    return value;
  };
  const firstName = read('firstName', 100, true);
  const lastName = read('lastName', 100, true);
  const email = read('email', 254, true).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = 'Enter a valid email address.';
  const phone = read('phone', 40);
  const region = read('region', 100, true);
  if (!regions.includes(region)) errors.region = 'Choose a region.';
  const supportType = read('supportType', 50, true);
  if (!supportTypes.includes(supportType)) errors.supportType = 'Choose a support type.';
  const selected = Array.isArray(body.interests) ? [...new Set(body.interests)] : [];
  if (!selected.length || selected.some(v => !interests.includes(v))) errors.interests = 'Choose at least one interest.';
  const message = read('message', 4000, true);
  const donorInterest = supportType === 'Donor' ? read('donorInterest', 300, true) : '';
  const university = supportType === 'University' ? read('university', 200, true) : '';
  const universityRole = supportType === 'University' ? read('universityRole', 200, true) : '';
  const sourcePage = read('sourcePage', 50, true);
  if (!sources.includes(sourcePage)) errors.sourcePage = 'Invalid source page.';
  if (body.consent !== true) errors.consent = 'Consent is required.';
  return { errors, data: { firstName, lastName, email, phone, region, supportType, interests: selected, message, donorInterest, university, universityRole, sourcePage } };
}
async function saveInquiry(db, data) {
  return db.transaction(async trx => {
    const [contact] = await trx('inquiry_contacts').insert({
      email: data.email, first_name: data.firstName, last_name: data.lastName, phone: data.phone || null, region: data.region
    }).onConflict('email').merge(['email']).returning('id');
    const recent = await trx('contact_inquiries').where({ contact_id: contact.id, consent: true })
      .where('created_at', '>', trx.raw("now() - interval '1 hour'")).count().first();
    if (Number(recent.count) >= 3) return false;
    const [record] = await trx('contact_inquiries').insert({
      contact_id: contact.id, support_type: data.supportType, interests: JSON.stringify(data.interests),
      message: data.message, donor_interest: data.donorInterest || null, university: data.university || null,
      university_role: data.universityRole || null, source_page: data.sourcePage, consent: true
    }).returning('id');
    await trx('crm_mail').insert({ inquiry_id: record.id, kind: 'confirmation', recipient: data.email });
    return true;
  });
}
module.exports = { validate, saveInquiry, regions, interests, supportTypes };
