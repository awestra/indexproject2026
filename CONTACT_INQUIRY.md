# Contact inquiry form
Run `npm install`, configure the existing DB_HOST, DB_PORT, DB_USER, DB_PASSWORD and DB_NAME environment variables, then run `npm run db:migrate` before deploying or starting the application. Set DB_SSL=false only for a local non-TLS database. Run `npm test` for validation and persistence-contract tests.

The migration creates inquiry_contacts (unique normalized email) and contact_inquiries (one row per submission, linked to contact). Existing contact details update on repeat submissions; inquiries remain separate. Staff dashboard/routing is not part of this card. Confirm the schema with the database teammate before running the migration in production.

The form records the originating site section when reached via a contact link, or contact for direct visits. Conditional details are required for donor and university inquiries. Submission confirmation appears only after the database transaction succeeds.
