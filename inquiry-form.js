(() => {
  // Build the shared public inquiry form once. The server remains responsible
  // for validating every submitted field; client checks improve the experience.
  function initInquiryForm() {
  const root = document.getElementById('inquiry-form-root');
  if (!root || root.dataset.initialized === 'true') return;
  root.dataset.initialized = 'true';
  const options = values => '<option value="">Choose one</option>' + values.map(v => '<option>' + v.replace(/&/g, '&amp;') + '</option>').join('');
  root.innerHTML = `
    <p class="inquiry-intro">Tell us how you would like to get involved. Required fields are marked *.</p>
    <form id="inquiry-form">
      <div hidden><label>Website<input name="website" tabindex="-1" autocomplete="off"></label></div>
      <div class="inquiry-grid">
        <label>First name *<input name="firstName" autocomplete="given-name" required maxlength="100"></label>
        <label>Last name *<input name="lastName" autocomplete="family-name" required maxlength="100"></label>
      </div>
      <label>Email address *<input name="email" type="email" autocomplete="email" required maxlength="254"></label>
      <label>Phone (optional)<input name="phone" type="tel" autocomplete="tel" maxlength="40"></label>
      <label>Region *<select name="region" required>${options(['Solomon Islands','Pacific Islands','North America','Europe','Asia','Africa','South America','Other'])}</select></label>
      <fieldset><legend>Areas of interest *</legend>
        ${['Education','Clean water, safe homes & food','Jobs & livelihoods','General support'].map(v => `<label class="inquiry-check"><input type="checkbox" name="interests" value="${v.replace(/&/g,'&amp;')}">${v.replace(/&/g,'&amp;')}</label>`).join('')}
      </fieldset>
      <label>How would you like to support SR&C? *<select name="supportType" required>${options(['Donor','University','Business','Volunteer','Other'])}</select></label>
      <div data-conditional="Donor" hidden><label>What type of giving are you interested in? *<input name="donorInterest" maxlength="300" disabled></label></div>
      <div data-conditional="University" hidden><label>University or institution *<input name="university" maxlength="200" disabled></label><label>Role or area of collaboration *<input name="universityRole" maxlength="200" disabled></label></div>
      <label>Your message *<textarea name="message" rows="5" maxlength="4000" required></textarea></label>
      <label class="inquiry-check"><input type="checkbox" name="consent" required> I consent to SR&C storing my information and contacting me about this inquiry. *</label>
      <button class="button" type="submit">Send inquiry</button>
      <p class="inquiry-status" role="status" aria-live="polite"></p>
    </form>`;
  const form = root.querySelector('form');
  const status = form.querySelector('.inquiry-status');
  const button = form.querySelector('button');
  let sourcePage = 'contact';
  // Remember the section that opened the contact form so the inquiry record
  // carries useful referral context without accepting it from a form field.
  document.addEventListener('click', event => {
    const link = event.target.closest('a[href="#contact"]');
    if (link) sourcePage = link.closest('section')?.id || location.hash.slice(1) || 'contact';
  });
  function conditional() {
    // Hidden conditional fields are disabled as well as hidden, so stale values
    // are excluded from FormData and cannot accidentally become required.
    root.querySelectorAll('[data-conditional]').forEach(group => {
      const active = group.dataset.conditional === form.elements.supportType.value;
      group.hidden = !active;
      group.querySelectorAll('input').forEach(input => { input.disabled = !active; input.required = active; });
    });
  }
  const cards = [...document.querySelectorAll('.support-card')];
  function syncCards() {
    const value = form.elements.supportType.value;
    cards.forEach(card => card.setAttribute('aria-pressed', String(card.dataset.support === value || (card.dataset.support === 'Partner' && ['Business', 'University'].includes(value)))));
  }
  cards.forEach(card => card.addEventListener('click', () => {
    const field = form.elements.supportType;
    field.value = card.dataset.support === 'Partner' ? 'Business' : card.dataset.support;
    conditional(); syncCards();
    sourcePage = 'involved';
    field.focus();
  }));
  form.elements.supportType.addEventListener('change', () => { conditional(); syncCards(); });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const fields = new FormData(form);
    const payload = { ...Object.fromEntries(fields), interests: fields.getAll('interests'), consent: fields.has('consent'), sourcePage };
    // Browsers do not treat a checkbox group as required automatically, so
    // enforce the group rule before sending the request.
    if (!payload.interests.length) { status.textContent = 'Please select at least one area of interest.'; return; }
    button.disabled = true;
    status.textContent = 'Sending your inquiry…';
    try {
      const response = await fetch('/api/inquiries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const result = response.headers.get('content-type')?.includes('application/json') ? await response.json() : {};
      if (response.status === 429 && !result.message) result.message = 'Too many inquiries were submitted. Please try again later.';
      if (!response.ok) { status.textContent = result.errors ? Object.values(result.errors).join(' ') : result.message || 'Please try again.'; return; }
      form.reset(); conditional(); syncCards(); sourcePage = 'contact';
      if (result.inquiryNumber && result.emailStatus === 'sent') {
        status.textContent = `Inquiry ${result.inquiryNumber} received. We emailed a confirmation to ${payload.email}.`;
      } else if (result.inquiryNumber) {
        status.textContent = `Inquiry ${result.inquiryNumber} was received and saved, but we could not send the confirmation email.`;
      } else {
        status.textContent = result.message;
      }
    } catch { status.textContent = 'Unable to connect. Your information is still here; please try again.'; }
    finally { button.disabled = false; }
  });
  }
  window.initInquiryForm = initInquiryForm;
  initInquiryForm();
})();
