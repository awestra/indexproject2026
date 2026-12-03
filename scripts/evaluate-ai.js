require('dotenv').config({ quiet: true });
const fs = require('node:fs/promises');
const path = require('node:path');
const samples = require('../test/fixtures/ai-inquiries');
const { localTriage } = require('../server/ai-policy');
const { createGemini, model } = require('../server/ai-gemini');
const owners = [{ email: 'admin@example.test', role: 'admin', workload: 3 },
  { email: 'editor@example.test', role: 'editor', workload: 1 }, { email: 'viewer@example.test', role: 'viewer', workload: 0 }];

// Score local triage or the optional Gemini path against synthetic, manually
// labelled samples; this evaluator never reads live inquiry records.
async function evaluate({ live = false } = {}) {
  if (live && !process.env.GEMINI_API_KEY) throw new Error('Set GEMINI_API_KEY locally before evaluating Gemini. No credentials were printed.');
  const gemini = createGemini();
  const rows = [];
  for (const sample of samples) {
    let predicted = localTriage(sample.record, owners), engine = 'local', reason = '';
    if (live) {
      const result = await gemini.inquiry(sample.record, owners);
      if (result.output) { const { reply, ...triage } = result.output; predicted = triage; engine = 'gemini'; }
      else { engine = 'fallback'; reason = result.reason; }
    }
    const incorrect = Object.keys(sample.expected).filter(key => sample.expected[key] !== predicted[key]);
    rows.push({ id: sample.id, expected: sample.expected, predicted, incorrect, engine, ...(reason ? { reason } : {}) });
    if (live && rows.length % 6 === 0) console.log(`Evaluated ${rows.length}/${samples.length} synthetic inquiries.`);
  }
  const totals = Object.fromEntries(['type', 'pillar', 'value', 'spam', 'owner'].map(key =>
    [key, rows.filter(row => row.expected[key] === row.predicted[key]).length]));
  const tp = rows.filter(row => row.expected.spam && row.predicted.spam).length;
  const fp = rows.filter(row => !row.expected.spam && row.predicted.spam).length;
  const fn = rows.filter(row => row.expected.spam && !row.predicted.spam).length;
  return { sampleCount: rows.length, totals, exact: rows.filter(row => !row.incorrect.length).length,
    spamPrecision: tp / (tp + fp || 1), spamRecall: tp / (tp + fn || 1),
    engines: { gemini: rows.filter(row => row.engine === 'gemini').length, fallback: rows.filter(row => row.engine === 'fallback').length }, rows };
}

// --rebuild-report reuses a checked-in result without model calls. --gemini
// opts in to external evaluation and writes a separate report.
async function main() {
  const live = process.argv.includes('--gemini');
  const filename = live ? 'ai-gemini-accuracy-report.md' : 'ai-accuracy-report.md';
  const result = process.argv.includes('--rebuild-report')
    ? JSON.parse(await fs.readFile(path.join(__dirname, '..', 'docs', filename.replace('.md', '.json')), 'utf8'))
    : await evaluate({ live });
  const geminiRows = result.rows.filter(row => row.engine === 'gemini');
  const percentage = count => (100 * count / result.sampleCount).toFixed(1) + '%';
  const report = `# Inquiry triage evaluation\n\nRun date: 2026-12-02. Mode: ${live ? 'Gemini ' + model + ' with local fallback' : 'local fallback only; Gemini not tested'}.\n\n` +
    `Dataset: ${result.sampleCount} realistic, synthetic inquiries, manually labelled in test/fixtures/ai-inquiries.js. No real personal information. Includes donors, universities, businesses, volunteers, partners, general questions, spam, mixed intent, and prompt injection. These are development examples, not a held-out or independent benchmark.\n\n` +
    `| Measure | Correct | Accuracy |\n| --- | --- | --- |\n` + Object.entries(result.totals).map(([key, count]) => `| ${key} | ${count}/${result.sampleCount} | ${percentage(count)} |`).join('\n') +
    `\n| All fields together | ${result.exact}/${result.sampleCount} | ${percentage(result.exact)} |\n\n` +
    `Spam precision: ${(100 * result.spamPrecision).toFixed(1)}%. Spam recall: ${(100 * result.spamRecall).toFixed(1)}%.\n\nGemini responses: ${result.engines.gemini}. Gemini failures using fallback: ${result.engines.fallback}. ` +
    (live ? 'Do not interpret fallback results as Gemini accuracy.' : 'No Gemini API calls were made. A live Gemini accuracy claim cannot be made without a configured key and another evaluation run.') +
    (geminiRows.length ? `\n\n## Gemini-only subset\n\nGemini produced usable responses for ${geminiRows.length}/${result.sampleCount} samples. On that subset, ${geminiRows.filter(row => !row.incorrect.length).length}/${geminiRows.length} matched all fields. This subset excludes failed or rejected responses, so it is subject to selection bias and does not establish accuracy across all inquiries. The table above measures the complete deployed workflow, including local fallback.\n\n` +
      `| Field | Correct on Gemini subset |\n| --- | --- |\n` + ['type', 'pillar', 'value', 'spam', 'owner'].map(key => `| ${key} | ${geminiRows.filter(row => row.expected[key] === row.predicted[key]).length}/${geminiRows.length} |`).join('\n') : '') +
    `\n\n## Errors\n\n` + result.rows.filter(row => row.incorrect.length).map(row =>
      `- Sample ${row.id}: ${row.incorrect.map(key => `${key}: expected ${JSON.stringify(row.expected[key])}, predicted ${JSON.stringify(row.predicted[key])}`).join('; ')}.`).join('\n') +
    `\n\n## Interpretation\n\nMixed intent and unfamiliar spam need human judgement. Fixed vocabulary intentionally loses nuance in exchange for keeping raw messages out of Gemini. Owner accuracy uses a synthetic workload policy, not independently established staff expertise. Potential value is a collaboration priority, never a prediction of donation amount or the worth of a person. No automated deletion, response sending, or publishing is enabled.\n\nBefore deployment, staff should independently label a separate sample, review false negatives and mixed intent, and rerun after changing rules or models. The workspace records every override with the original suggestion, final decision, reason, reviewer, and timestamp; agreement is reported separately from this accuracy evaluation.\n\nReproduce: npm.cmd run ai:evaluate. After configuring a free-tier key, run npm.cmd run ai:evaluate -- --gemini. Live runs write a separate report and retain the baseline.\n`;
  await fs.mkdir(path.join(__dirname, '..', 'docs'), { recursive: true });
  await fs.writeFile(path.join(__dirname, '..', 'docs', filename), report);
  await fs.writeFile(path.join(__dirname, '..', 'docs', filename.replace('.md', '.json')), JSON.stringify(result, null, 2) + '\n');
  console.log(`Evaluated ${result.sampleCount} inquiries. Exact agreement: ${result.exact}/${result.sampleCount}. Report: docs/${filename}`);
}
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { evaluate };
