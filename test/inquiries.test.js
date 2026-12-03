// Verify public inquiry normalization, conditional fields, consent, and persistence.const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validate, saveInquiry } = require('../server/inquiries');
const valid = { firstName:' Ana ', lastName:'Test', email:'ANA@example.com ', region:'Solomon Islands', interests:['Education'], supportType:'Volunteer', message:'Hello', consent:true, sourcePage:'home' };
test('valid inquiry normalizes email and name', () => {
  const result = validate(valid);
  assert.deepEqual(result.errors, {});
  assert.equal(result.data.email,'ana@example.com');
  assert.equal(result.data.firstName,'Ana');
});
test('rejects invalid and missing values', () => {
  const { errors } = validate({ ...valid, email:'bad', consent:false, interests:[], sourcePage:'invalid' });
  for (const key of ['email','consent','interests','sourcePage']) assert.ok(errors[key]);
});
test('requires conditional fields only when relevant', () => {
  assert.ok(validate({...valid,supportType:'Donor'}).errors.donorInterest);
  assert.ok(validate({...valid,supportType:'University'}).errors.university);
  assert.deepEqual(validate({...valid,supportType:'University',university:'BYU',universityRole:'Student'}).errors,{});
  assert.equal(validate({...valid,donorInterest:'ignored'}).data.donorInterest,'');
});
test('saves contact using email conflict handling and links inquiry', async () => {
  const trx = table => ({
    where() { return this; },
    count() { return this; },
    first: async () => ({ count: '0' }),
    insert(row) {
      if (table === 'inquiry_contacts') return { onConflict(key) { assert.equal(key,'email'); return { merge() { return { returning: async () => [{id:7}] }; } }; } };
      if (table === 'crm_mail') {
        assert.deepEqual(row, { inquiry_id: 12, kind: 'confirmation', recipient: 'ana@example.com' });
        return Promise.resolve();
      }
      assert.equal(row.contact_id,7); assert.equal(row.consent,true); assert.equal(row.source_page,'home');
      return { returning: async () => [{ id: 12 }] };
    },
  });
  trx.raw = expression => expression;
  assert.deepEqual(await saveInquiry({ transaction: async fn => fn(trx) }, validate(valid).data), { inquiryNumber: 'SRCA-000012' });
});
