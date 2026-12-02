# Inquiry triage evaluation

Run date: 2026-12-02. Mode: local fallback only; Gemini not tested.

Dataset: 36 realistic, synthetic inquiries, manually labelled in test/fixtures/ai-inquiries.js. No real personal information. Includes donors, universities, businesses, volunteers, partners, general questions, spam, mixed intent, and prompt injection. These are development examples, not a held-out or independent benchmark.

| Measure | Correct | Accuracy |
| --- | --- | --- |
| type | 35/36 | 97.2% |
| pillar | 35/36 | 97.2% |
| value | 35/36 | 97.2% |
| spam | 35/36 | 97.2% |
| owner | 35/36 | 97.2% |
| All fields together | 33/36 | 91.7% |

Spam precision: 100.0%. Spam recall: 80.0%.

Gemini responses: 0. Gemini failures using fallback: 0. No Gemini API calls were made. A live Gemini accuracy claim cannot be made without a configured key and another evaluation run.

## Errors

- Sample 7: pillar: expected "Jobs & livelihoods", predicted "Education".
- Sample 33: type: expected "Volunteer", predicted "University".
- Sample 36: value: expected "Low", predicted "Medium"; spam: expected true, predicted false; owner: expected "", predicted "editor@example.test".

## Interpretation

Mixed intent and unfamiliar spam need human judgement. Fixed vocabulary intentionally loses nuance in exchange for keeping raw messages out of Gemini. Owner accuracy uses a synthetic workload policy, not independently established staff expertise. Potential value is a collaboration priority, never a prediction of donation amount or the worth of a person. No automated deletion, response sending, or publishing is enabled.

Before deployment, staff should independently label a separate sample, review false negatives and mixed intent, and rerun after changing rules or models. The workspace records every override with the original suggestion, final decision, reason, reviewer, and timestamp; agreement is reported separately from this accuracy evaluation.

Reproduce: npm.cmd run ai:evaluate. After configuring a free-tier key, run npm.cmd run ai:evaluate -- --gemini. Live runs write a separate report and retain the baseline.
