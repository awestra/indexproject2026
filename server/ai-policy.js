const { interests, supportTypes } = require('./inquiries');
const types = ['Partner', ...supportTypes];
const values = ['High', 'Medium', 'Low'];
// Fixed local vocabularies keep triage explainable and avoid sending raw message
// text to an external model. These are cues for staff review, not decisions.
const rules = {
  Donor: /\b(donat\w*|fundrais\w*|sponsor\w*|grant|funding|pledge|philanthrop\w*)\b/i,
  University: /\b(university|student\w*|professor|faculty|research\w*|capstone|internship|academic)\b/i,
  Business: /\b(business|company|supplier|commercial|enterprise|procurement|corporate)\b/i,
  Volunteer: /\b(volunteer\w*|teach\w*|help out|give my time|mentoring)\b/i,
  Partner: /\b(partner\w*|collaborat\w*|ngo|charity|church|nonprofit)\b/i,
};
const pillarRules = [
  /\b(education|school\w*|classroom\w*|student\w*|teacher\w*|literacy|scholarship\w*|books)\b/i,
  /\b(water|sanitation|tank\w*|food|housing|homes?|shelter|wells?|nutrition)\b/i,
  /\b(jobs?|livelihood\w*|employment|employees?|business|enterprise|income|market|farming|skills)\b/i,
];

// Raw text stays on SRCA's server. Only this fixed vocabulary crosses the AI boundary.
function signals(record) {
  const message = String(record.message || '').slice(0, 4000);
  const typeCues = Object.entries(rules).filter(([, rule]) => rule.test(message)).map(([type]) => type);
  const pillarCues = pillarRules.flatMap((rule, index) => rule.test(message) ? [interests[index]] : []);
  return {
    selectedType: types.includes(record.support_type) ? record.support_type : 'Other',
    selectedPillars: interests.filter(pillar => (record.interests || []).includes(pillar)),
    typeCues, pillarCues,
    spamCue: /\b(casino|crypto returns|guaranteed profit|buy backlinks|seo services|lottery winner|wire transfer fee)\b/i.test(message),
    concreteOffer: /\b(commit\w*|pledge|matching|multi.year|proposal|equipment|budget|funding|grant)\b/i.test(message),
    urgent: /\b(urgent|deadline|this week)\b/i.test(message),
  };
}

// Produce a deterministic fallback from form selections, text cues, and the
// lightest eligible admin/editor workload. Flagged spam is never assigned.
function localTriage(record, owners = []) {
  const input = signals(record);
  const type = input.spamCue ? 'Other' : input.typeCues[0] || input.selectedType;
  const pillar = input.pillarCues[0] || input.selectedPillars[0] || 'General support';
  const ranked = owners.filter(owner => ['admin', 'editor'].includes(owner.role))
    .slice().sort((a, b) => Number(a.workload || 0) - Number(b.workload || 0) || a.email.localeCompare(b.email));
  return {
    type, pillar, value: input.spamCue ? 'Low' : input.concreteOffer ? 'High' : 'Medium',
    spam: input.spamCue, owner: input.spamCue ? '' : ranked[0]?.email || '',
  };
}

function localReply(triage) {
  if (triage.spam) return 'This inquiry was flagged for staff review. Confirm it is genuine before replying.';
  const next = {
    Donor: 'Could you share the kind of support you are considering and any preferences for its use?',
    University: 'Could you share your proposed project, timeline, and the support you would need from our team?',
    Business: 'Could you share the proposed collaboration and how it would support local communities?',
    Volunteer: 'Could you share your availability and the skills you would like to contribute?',
    Partner: 'Could you share your proposed partnership and the next step you have in mind?',
    Other: 'Could you share a little more about the support or information you are looking for?',
  };
  return `Hello,\n\nThank you for contacting SRCA about ${triage.pillar.toLowerCase()}. ${next[triage.type]}\n\nOur team will review your message and follow up.\n\nKind regards,\nSRCA team`;
}

// Treat generated output as untrusted; accept only known labels and eligible
// owners before saving or displaying a suggested classification.
function validTriage(triage, owners) {
  return triage && types.includes(triage.type) && interests.includes(triage.pillar) &&
    values.includes(triage.value) && typeof triage.spam === 'boolean' &&
    (triage.owner === '' || owners.some(owner => owner.email === triage.owner && ['admin', 'editor'].includes(owner.role)));
}

const numericProse = /[\d$%€£]|\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozen|hundred|thousand|million|billion|double|triple|half|quarter|twice)\b/i;
// Keep suggested replies short and free of numeric claims; staff can add facts
// from approved sources during review.
function validProse(text) {
  return typeof text === 'string' && text.trim().length > 0 && text.length <= 1600 && !numericProse.test(text);
}

// Figures are rendered from these immutable source facts, never model-authored prose.
// Project only approved, allow-listed facts while retaining source IDs for
// provenance and excluding identities and free-text fields.
function fieldFacts(rows) {
  return rows.flatMap(row => {
    const data = row.payload || {};
    if (row.status !== 'approved' || !['Clean Water', 'Education', 'Jobs & Livelihoods'].includes(data.project)) return [];
    const allowed = data.entryType === 'visit' ? ['people'] : data.entryType === 'business' ? ['employees', 'hours'] : [];
    return allowed.flatMap(metric => {
      const value = data.metrics?.[metric];
      if (!Number.isFinite(value) || value < 0 || value > 100000000 ||
          (metric !== 'hours' && !Number.isInteger(value))) return [];
      return [{ kind: 'field', sourceId: row.id, date: data.date, project: data.project, metric, value,
        text: `${data.project}: ${value} ${metric === 'people' ? 'people reported at this visit' : metric === 'employees' ? 'employees reported at this business' : 'hours reported at this business'}.` }];
    });
  });
}

module.exports = { types, values, interests, signals, localTriage, localReply, validTriage, validProse, fieldFacts };
