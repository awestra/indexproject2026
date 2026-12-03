# SR&C operations runbook

Use the [admin guide](admin-guide.md) for routine dashboard work. Use the [technical README](../README.md) for environment setup, migrations, and deployment. Before handoff, SR&C should record its staff administrator, technical maintainer, and backup contact in its internal team directory.

| Issue | What staff can do | When to escalate |
| --- | --- | --- |
| Field entry stays queued | Keep the draft on the original device. Reconnect, open **View queue**, select **Sign in to sync reports** if prompted, then select **Sync reports**. Confirm it appears in **Field reports** before discarding any local copy. | If it still fails, send the project or business, entry date, time of the attempt, and exact error to the technical maintainer. |
| Field entry lacks GPS or a matching profile | Leave it pending. Confirm the report refers to a published project or business and obtain verified coordinates and public-location clearance. Use the report’s correction workflow if available. | If the location cannot be verified or cleared, ask the SR&C admin how to handle the report. |
| Test or incorrect report appears publicly | Ask an admin to open **Field reports → All reports and archived reports** and archive the affected report. Check the Impact Map and Accountability page afterward. | For several reports, give the maintainer the confirmed report IDs and ask them to preview the affected records before running a batch. |
| Staff member cannot sign in | Check that they used the right email and authenticator entry, the device clock is automatic, and a fresh code is entered. | For a lost authenticator, contact the authorized maintainer. Verify the account holder’s identity before resetting MFA. |
| Inquiry email did not arrive | Look up the inquiry in **Contacts & inquiries**. If it exists, follow up from that record and log the reply. | If delivery fails repeatedly, have the maintainer check the email provider and sending configuration. |
| Export CSV is missing or incomplete | Verify the account is an Admin and check the active CRM filters. Repeat the export after adjusting the scope. | If the expected rows are still missing, report the filters and approximate record count to the maintainer. |
| Website update did not appear | Check that **Publish draft** succeeded, the correct version was selected, and any required consent is current. Refresh the public page. | If publication still fails, send the item name, public page, and exact error. |
| Photo or story consent is withdrawn | Use **Manage consent → Withdraw item**. Check that the affected content and linked public display are gone. | If it remains publicly visible or was shared in an external update, notify the SR&C content owner. |
| AI suggestion is inaccurate | Review the source inquiry or report. Edit the **Reply draft** and review **Inquiry details** before approval, or continue with a manual reply in **Contacts & inquiries**. | Report repeat issues to the maintainer with a sample that excludes private inquiry or beneficiary details. |
| Site, login, or dashboard is unavailable | Record the URL, time, and error. Check whether the problem also affects another staff member. | The maintainer should check hosting logs, database connectivity, and recent deployment or migration changes before retrying. |

## What to send when escalating

Include the affected page, account role, time and time zone, expected behavior, actual error, and a record reference if available. Redact passwords, authenticator codes, private photos, contact details, and credentials from screenshots and logs. After a fix, repeat the original task and record whether it worked.
