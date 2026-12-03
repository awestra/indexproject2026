# Manage records

Administrators can manage accounts from **User accounts**. Field report, application, and AI draft record controls are available from their respective workspaces. Editors and viewers retain their existing permissions and cannot use these administrative correction/archive controls. All writes require CSRF validation. Changes require a reason and a current record revision, and archive/reactivate actions require explicit confirmation. The audit records actor, timestamp, action, reason, and before/after snapshots without password hashes, authenticator secrets, or provider tokens.

## Accounts

Create an ordinary User with a first name, last name, email, and initial password. The profile and password account are created together in RDS. Assign Admin, Editor, or Viewer separately in User accounts; an authenticator is still required for staff. Admins can update names, phone, and email, and set temporary passwords that must be changed at the next sign-in. Email changes preserve the authenticator and linked account data. Legacy app-only accounts have no separate editable profile.

Administrators can permanently delete an account from its record by entering its email and a reason. Accounts with linked records must be deactivated instead. Deactivate/reactivate remains available. The identity and linked records remain for attribution. Deactivation blocks password login, MFA enrollment, MFA verification, and existing sessions on their next request. The last active admin with an enrolled authenticator cannot be deactivated or demoted. The internal system audit account is not manageable.

## Field reports

Create field visits or business reports from admin, or continue submitting from the field app. Manage records lists pending, approved, rejected, and archived reports. Correct dates, metrics, GPS, and private notes; select Pending, Needs changes, or Rejected and record the reason. Corrections withdraw an existing public map location and reset approval. Approval happens in **Review field reports**, where an administrator must choose the linked published project/business and confirm clearance of the public location. Reapproval updates the same location rather than creating duplicates. Archiving withdraws the location; restoration returns the report to pending review.

## Applications, milestones and progress reports

Applicants continue creating applications and submitting reports through their existing workflows. Staff continue creating rubric reviews and milestones in Student applications. Manage records adds the missing correction/archive workflows:

- Application corrections edit team name, institution, project title, summary, and team members. They reset the application to Submitted and archive previous rubric reviews. Applications with active milestones are protected to retain decision/funding history.
- Milestone corrections edit title, description, sequence, amount, currency, and due date before reports have been submitted. Released funding and its supporting records cannot be rewritten or archived.
- Progress-report corrections edit content and attachment links, clear report approval, and return the milestone to report review. Archiving/restoring a report also removes the milestone's approval. Reviewers must explicitly review the current supporting evidence again.
- Rubric reviews can be archived/restored while the application is Submitted or Under review. Reviews supporting a decided application are preserved. Score and comment editing remains in the existing rubric review screen.

Archived applications, milestones, reports, and reviews are excluded from normal active workflows. Manage records retains them for inspection/restoration. Archive rows are not hard-deleted. Funding release checks reject archived milestones/applications, and reviewing a report cannot reset an already released milestone.

## Site Management and AI

Administrators can archive and restore items from Site Management, including its Archived view. Archiving removes the public projection and invalidates the consent generation. Restoration leaves the item unpublished, requiring fresh publishing and any required story/photo consent. Use its existing editor for content changes and photo uploads. The separate Public site content editor already has CRUD and is unchanged by this workflow.

Archive AI drafts to remove them from AI review while keeping their review history. Restore returns them to Draft and clears approval. All regenerated or restored content requires explicit human approval before download. No archive/correction action invokes an AI service or sends an email.

## Deployment

Run `npm.cmd run db:migrate` before starting this version. The private migration adds archive fields, staff activation, and private administrative audit events; the field migration adds review decisions/archive fields in the existing field-report schema. The migration runner routes these changes to the established private/public connections. Preserve archive and audit data when rolling back; these migrations intentionally reject destructive rollback.

Demo mode explains that saved-record management requires the database-backed server. No real records are modified in demo mode. The new tests use disposable PostgreSQL-compatible databases and cover account protections, revision conflicts, field correction/approval, funding protections, archive visibility, approval invalidation, role authorization, and CSRF.
