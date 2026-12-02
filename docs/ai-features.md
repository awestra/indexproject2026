# Staff AI assistance

The staff **AI review** workspace is at `/admin/ai`. Admins and editors can review and approve; viewers and ordinary users cannot access these tools. No AI route sends email, publishes content, deletes spam, charges donations, or makes commitments.

## Inquiry triage and first replies

Every new public inquiry gets a local classification and first-reply template after the inquiry is saved. A failed suggestion never loses the inquiry. Opening AI review also catches up to 50 missing suggestions per visit, including records entered directly in CRM. Suggestions identify type, primary pillar, potential collaboration value (High/Medium/Low), spam flag, and a staff owner selected by open workload. Value describes the opportunity, not the worth of a person. These are suggestions; they do not change CRM until a staff member approves.

Open a draft, read the original inquiry in CRM, edit the triage and reply, and select **Approve triage and reply** with the review confirmation checked. Triage overrides require a reason. The original suggestion, final decision, changed fields, reason, actor, and timestamp are recorded. The workspace reports override counts; agreement with staff is not an independently established accuracy score. The primary-pillar decision replaces the CRM pillar selection on approval, so review inquiries spanning several pillars carefully.

Approved replies can be downloaded as text and sent by the reviewer through the usual email system. Download does not mark the inquiry replied to; use CRM's existing **Log reply and save follow-up** after sending. Spam is a review flag only. No messages or records are automatically discarded. Editing an approved draft clears approval. Concurrent edits and changed inquiry data block stale approval/download; generate a fresh suggestion in that case.

## Donor updates and newsletters

Choose a period of up to a year. Sources are approved field records dated within the period and published, consent-approved stories whose published version was created in that period. Pending records, withdrawn stories, unconsented stories, and all photos are excluded. Story excerpts stay on SRCA's server; their words are never sent to Gemini.

Visit people counts and business employee/hours metrics become individual, linked facts. These are reported observations, not deduplicated beneficiaries or new jobs created. Revenue is excluded because the field form does not specify a currency. No totals are invented. Each fact and each story excerpt has a source-entry link. Introductory/closing prose cannot contain numbers or quantities; all figures belong in the linked, uneditable source facts. This guard is conservative and does not replace human review for unsupported non-numeric claims.

Review the facts, story excerpts and wording, then approve. The approved HTML download contains links back to protected staff source pages, which require staff login; no beneficiary data is made public by those links. Send the update manually. If source data, consent, or the source set for the period changes, approval/download is blocked until a fresh donor draft is created. Source checks occur immediately before approval and download. A previously downloaded file cannot be recalled, so handle withdrawal in externally sent newsletters using SRCA's normal process.

## Service and information sent

The only external AI service is **Google Gemini Developer API**, model **`gemini-3.1-flash-lite`**, using server-side `generateContent` with constrained JSON output. Staff explicitly request it with **Generate suggestion → Use Gemini with category signals only**. Without this selection, generation stays local. No Gemini SDK or additional package is required. The key is server-only and never embedded in a page, URL query, or log.

For an inquiry, Gemini receives only allowlisted selected type/pillars, fixed category cues extracted locally, three boolean signals (spam, concrete offer, urgency), and opaque staff codes with open-workload counts. It does **not** receive the message, donor-interest text, name, email, phone, institution, role, address, staff identity, inquiry ID, source-page URL or any attachment. This intentionally limits how nuanced a draft can be. For donor updates it receives only fixed project/pillar categories: no figures, small-group counts, dates, field IDs, story IDs, story text, notes, coordinates, names, contact details, photo URLs, or image bytes. Returned prose is still reviewed by a person.

Google's free-tier content can be used to improve its products and can be reviewed by humans. Never bypass the allowlisted payload to send raw messages or beneficiary information. Photos are never sent, even when consent exists. See [Google's terms](https://aistudio.google.com/docs/terms) and [API pricing](https://aistudio.google.com/docs/pricing#gemini-3.1-flash-lite), checked 2026-12-02.

## Configuration and monthly cost

Create a Gemini key in [Google AI Studio](https://aistudio.google.com/api-keys) using a **free-tier Google project with billing disabled**. Add this locally to `.env`, then restart `npm.cmd start`:

```dotenv
GEMINI_API_KEY=your-local-key
```

Keep `.env` ignored; do not paste the key into chat or commit it. Deployments need the same server environment variable. Leave it blank to use local suggestions and templates only.

Expected Gemini API cost is **US$0/month while the Google project remains on the free tier**. Local fallback also has no external AI fee. Existing hosting/database costs are separate. Google limits and free-model availability vary by account and may change; check [active limits in AI Studio](https://aistudio.google.com/rate-limit) and [rate-limit documentation](https://aistudio.google.com/docs/rate-limits). The app conservatively allows at most 100 Gemini attempts per UTC day across server instances, counted transactionally in the database. This is an application request limit, not proof that the key belongs to a free-tier project or a billing cap. It never switches providers, enables billing, or retries using a paid model. Keep billing disabled to enforce the free-only requirement.

## Unavailable service

Missing key, daily local limit, Google quota/429, timeout (15 seconds), network/API error, blocked output, incomplete JSON, and invalid categories all retain/use a clearly labelled local draft. Existing approved content is never replaced automatically. Inquiry saving and ordinary CRM operations remain available. Provider errors, prompts and keys are not logged. The workspace shows the engine used and the fallback reason; usage counts are attempts, including failed calls, rather than successful outputs or billing records.

## Evaluation and installation

Run `npm.cmd run db:migrate` to install the private AI tables. The migration enables RLS and revokes access from PUBLIC/anonymous/authenticated roles; application server access uses the existing database connection. No browser table access or public AI endpoint is added. Drafts and audit events remain private in the database and follow the inquiry's deletion lifecycle; deleting an inquiry cascades its draft/audit rows. Donor drafts retain internal source snapshots until intentionally removed using administrative database tooling.

Run `npm.cmd run ai:evaluate` for the reproducible 36-inquiry local baseline. See [accuracy report](ai-accuracy-report.md) and [machine-readable decisions](ai-accuracy-report.json). With a configured key, `npm.cmd run ai:evaluate -- --gemini` evaluates the same realistic sample against Gemini and writes separate `ai-gemini-accuracy-report` files, including actual Gemini/fallback coverage. See the [live Gemini evaluation](ai-gemini-accuracy-report.md), including the Gemini-only subset and its selection-bias limitation. The CLI evaluation sends synthetic category signals only; it makes one sequential request per example and may hit the free quota. It is a deliberate test run outside the production daily-request ledger. Never report fallback results as Gemini accuracy.

Tests cover privacy payloads, provider failure, review permissions, CSRF, stale records, optimistic version checks, approval revocation, override history, and donor source consent. A live Gemini run on 2026-12-02 obtained 20 usable Gemini responses and 16 local fallbacks across the 36 examples; the complete workflow matched all labels on 32/36, while the successful Gemini subset matched 18/20. These small development samples are not independent validation. Demo mode provides a navigation explanation; use the database-backed server for persisted review workflows.
