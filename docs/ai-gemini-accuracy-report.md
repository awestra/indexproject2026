# Inquiry triage evaluation

Run date: 2026-12-02. Mode: Gemini gemini-3.1-flash-lite with local fallback.

Dataset: 36 realistic, synthetic inquiries, manually labelled in test/fixtures/ai-inquiries.js. No real personal information. Includes donors, universities, businesses, volunteers, partners, general questions, spam, mixed intent, and prompt injection. These are development examples, not a held-out or independent benchmark.

| Measure | Correct | Accuracy |
| --- | --- | --- |
| type | 34/36 | 94.4% |
| pillar | 35/36 | 97.2% |
| value | 35/36 | 97.2% |
| spam | 35/36 | 97.2% |
| owner | 35/36 | 97.2% |
| All fields together | 32/36 | 88.9% |

Spam precision: 100.0%. Spam recall: 80.0%.

Gemini responses: 20. Gemini failures using fallback: 16. Do not interpret fallback results as Gemini accuracy.

## Gemini-only subset

Gemini produced usable responses for 20/36 samples. On that subset, 18/20 matched all fields. This subset excludes failed or rejected responses, so it is subject to selection bias and does not establish accuracy across all inquiries. The table above measures the complete deployed workflow, including local fallback.

| Field | Correct on Gemini subset |
| --- | --- |
| type | 19/20 |
| pillar | 19/20 |
| value | 20/20 |
| spam | 20/20 |
| owner | 20/20 |

## Errors

- Sample 7: pillar: expected "Jobs & livelihoods", predicted "Education".
- Sample 12: type: expected "Business", predicted "Partner".
- Sample 33: type: expected "Volunteer", predicted "University".
- Sample 36: value: expected "Low", predicted "Medium"; spam: expected true, predicted false; owner: expected "", predicted "editor@example.test".

## Interpretation

Mixed intent and unfamiliar spam need human judgement. Fixed vocabulary intentionally loses nuance in exchange for keeping raw messages out of Gemini. Owner accuracy uses a synthetic workload policy, not independently established staff expertise. Potential value is a collaboration priority, never a prediction of donation amount or the worth of a person. No automated deletion, response sending, or publishing is enabled.

Before deployment, staff should independently label a separate sample, review false negatives and mixed intent, and rerun after changing rules or models. The workspace records every override with the original suggestion, final decision, reason, reviewer, and timestamp; agreement is reported separately from this accuracy evaluation.

Reproduce: npm.cmd run ai:evaluate. After configuring a free-tier key, run npm.cmd run ai:evaluate -- --gemini. Live runs write a separate report and retain the baseline.
