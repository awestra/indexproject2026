const { randomUUID, createHash } = require('node:crypto');
const { provisioningKey, encryptSecret, decryptSecret } = require('./staff-mfa');
const { normalizeReport } = require('./field-reports');
const { validDate } = require('./crm-dates');
const { validateApplication } = require('./portal');

// The admin routes pass business input to this domain layer instead of building
// SQL from URL values. This allow-list maps supported record kinds to known
// tables, schemas, and permissions, preventing a client from selecting an
// arbitrary database table by changing a route parameter.

class RecordError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
const definitions = {
  users: { label: 'User accounts' },
  field: { label: 'Field reports', table: 'field_reports', field: true },
  applications: { label: 'University applications', table: 'board_applications', schema: true },
  milestones: { label: 'Milestones', table: 'application_milestones', schema: true },
  reviews: { label: 'Rubric reviews', table: 'application_reviews', schema: true, readOnly: true },
  reports: { label: 'Progress reports', table: 'milestone_reports', schema: true },
  content: { label: 'Site Management items', table: 'site_documents', readOnly: true },
  ai: { label: 'AI drafts', table: 'ai_drafts', readOnly: true },
};
function clean(body, name, max, required = true) {
  const value = typeof body[name] === 'string' ? body[name].trim() : '';
  if ((!value && required) || value.length > max || value.includes('\0'))
    throw new RecordError('Check ' + name.replaceAll('_', ' ') + '.');
  return value;
}
// Audit snapshots and revision hashes exclude credentials and provider secrets.
// Staff can review what business data changed without duplicating authentication
// material into the audit table or showing it in a record editor.
const safe = (row) =>
  Object.fromEntries(
    Object.entries(row || {}).filter(([key]) => !/password|secret|token|authentication_provider/i.test(key)),
  );
const revision = (row) =>
  createHash('sha256')
    .update(JSON.stringify(safe(row)))
    .digest('hex');
const numericId = (value) => typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value);

function createAdminRecords({ db, fieldDb = db, profileAccounts = false, createAccount, hashPassword }) {
  const auditSchema = db.client.config.searchPath?.[0] || 'public';
  const table = (kind, connection = db) => {
    const def = definitions[kind];
    if (!def?.table) throw new RecordError('Record type not found.', 404);
    return def.schema ? connection.withSchema('srca').table(def.table) : connection(def.table);
  };
  const connectionFor = (kind) => (definitions[kind]?.field ? fieldDb : db);
  async function account(email, connection = db) {
    if (typeof email !== 'string' || email === 'system@srca.invalid' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      throw new RecordError('Account not found.', 404);
    const profile =
      profileAccounts &&
      (await connection
        .withSchema('srca')
        .table('users')
        .whereRaw('lower(email) = ?', [email])
        .first('user_id', 'email', 'first_name', 'last_name', 'phone', 'account_active', 'access_role'));
    const staff = await connection('staff_accounts').where({ email }).first('email', 'role', 'account_active');
    if (!profile && !staff) throw new RecordError('Account not found.', 404);
    return {
      ...(profile || staff),
      email,
      account_active: profile ? profile.account_active : staff.account_active,
      access_role: profile?.access_role || staff.role,
      legacy: !profile,
    };
  }
  async function assertAdmin(actor, connection = db) {
    const staff = await connection
      .withSchema(auditSchema)
      .table('staff_accounts')
      .where({ email: actor.email, role: 'admin', password_hash: actor.passwordHash, mfa_secret: actor.enrollment })
      .first();
    if (!staff || staff.account_active === false)
      throw new RecordError('Your administrator access changed. Sign in again.', 403);
    if (profileAccounts) {
      const profile = await connection
        .withSchema('srca')
        .table('users')
        .whereRaw('lower(email) = ?', [actor.email])
        .first();
      if (profile && (!profile.account_active || profile.access_role !== 'Admin' || profile.mfa_enabled))
        throw new RecordError('Administrator access required.', 403);
    }
  }
  async function audit(connection, kind, id, action, actor, reason, before, after) {
    await connection('admin_record_events').insert({
      kind,
      record_id: String(id),
      action,
      actor: actor.email,
      reason,
      before: JSON.stringify(safe(before)),
      after: JSON.stringify(safe(after)),
    });
  }
  async function profileAudit(connection, actor) {
    await connection.raw(
      "SELECT set_config('srca.actor_user_id', user_id::text, true) FROM srca.users WHERE lower(email) = ? LIMIT 1",
      [actor.email],
    );
  }
  async function get(kind, id, connection = connectionFor(kind), lock = false) {
    if (kind === 'users') return account(id, connection);
    if (!definitions[kind]) throw new RecordError('Record type not found.', 404);
    if (['applications', 'milestones', 'reviews', 'reports'].includes(kind) && !numericId(String(id)))
      throw new RecordError('Record not found.', 404);
    if (['field', 'ai'].includes(kind) && !/^[a-f0-9-]{36}$/i.test(id)) throw new RecordError('Record not found.', 404);
    const query = table(kind, connection).where({ id });
    if (lock) query.forUpdate();
    const row = await query.first();
    if (!row) throw new RecordError('Record not found.', 404);
    return row;
  }
  function expect(row, token) {
    // A second admin may save while this edit form is open. Comparing the hash
    // of the current safe row implements optimistic concurrency: a stale form
    // receives 409 instead of silently overwriting a newer record revision.
    if (revision(row) !== token) throw new RecordError('This record changed. Reload it before saving.', 409);
  }
  async function preserveAdmin(email, connection) {
    const current = await account(email, connection);
    const enrollment = await connection('staff_accounts')
      .where({ email, role: 'admin' })
      .whereNotNull('mfa_secret')
      .whereNot('mfa_secret', '')
      .first();
    if (!enrollment || !current.account_active || !['admin', 'Admin'].includes(current.access_role)) return;
    let others = connection('staff_accounts as s')
      .where({ 's.role': 'admin', 's.account_active': true })
      .whereNot('s.email', email)
      .whereNotNull('s.mfa_secret')
      .whereNot('s.mfa_secret', '');
    if (profileAccounts)
      others.whereRaw(`(NOT EXISTS(SELECT 1 FROM srca.users u WHERE lower(u.email)=lower(s.email)) OR
      EXISTS(SELECT 1 FROM srca.users u WHERE lower(u.email)=lower(s.email) AND u.account_active=true AND u.access_role='Admin'
        AND u.mfa_enabled=false))`);
    if (!(await others.first()))
      throw new RecordError('Keep at least one active administrator with an enrolled authenticator.', 409);
  }
  async function protectFunding(kind, row, connection) {
    const milestones = connection.withSchema('srca').table('application_milestones');
    let milestone;
    if (kind === 'applications') {
      if (await milestones.where({ application_id: row.id }).whereNull('archived_at').first())
        throw new RecordError('This application has milestones. Preserve its details and funding history.', 409);
    } else if (kind === 'milestones') milestone = row;
    else if (kind === 'reports') milestone = await milestones.where({ id: row.milestone_id }).forUpdate().first();
    if (milestone && (milestone.status === 'released' || milestone.released_at))
      throw new RecordError('Released funding and its supporting records cannot be edited or archived.', 409);
  }
  function reportData(body, id = randomUUID()) {
    const lat = clean(body, 'latitude', 30, false),
      lng = clean(body, 'longitude', 30, false);
    const report = normalizeReport({
      id,
      project: body.project,
      date: body.date,
      entryType: body.entryType,
      people: body.people,
      employees: body.employees,
      hours: body.hours,
      revenue: body.revenue,
      notes: body.notes || '',
      coordinates: lat || lng ? { lat: Number(lat), lng: Number(lng) } : null,
    });
    if (!report || !!lat !== !!lng) throw new RecordError('Check the field report date, metrics, and coordinates.');
    return report;
  }
  return {
    definitions,
    get,
    revision,
    // All list/detail methods resolve the kind through definitions above. This
    // is important because Knex table identifiers cannot be safely supplied as
    // ordinary user-value bindings; validating the name first is the table-level
    // allow-list, while row values remain parameterized by the query builder.
    async list(kind, page = 1) {
      if (kind === 'users') {
        const accounts = await db('staff_accounts').select('email', 'role', 'account_active');
        const profiles = profileAccounts
          ? await db
              .withSchema('srca')
              .table('users')
              .select('email', 'first_name', 'last_name', 'access_role', 'account_active')
              .whereNot('email', 'system@srca.invalid')
          : [];
        const merged = new Map(accounts.map((row) => [row.email, row]));
        for (const row of profiles) merged.set(row.email, row);
        return [...merged.values()]
          .filter((row) => row.email !== 'system@srca.invalid')
          .sort((a, b) => a.email.localeCompare(b.email))
          .slice((page - 1) * 50, page * 50 + 1);
      }
      const columns = {
        field: ['id', 'payload', 'status', 'review_state', 'archived_at'],
        applications: ['id', 'team_name', 'project_title', 'status', 'archived_at'],
        milestones: ['id', 'application_id', 'title', 'status', 'archived_at'],
        reviews: ['id', 'application_id', 'reviewer_user_id', 'archived_at'],
        reports: ['id', 'milestone_id', 'status', 'archived_at'],
        content: ['id', 'kind', 'state', 'archived_at'],
        ai: ['id', 'kind', 'inquiry_id', 'status', 'archived_at'],
      };
      return table(kind, connectionFor(kind))
        .select(columns[kind])
        .orderBy('id')
        .limit(51)
        .offset((page - 1) * 50);
    },
    async archivedContent(page = 1) {
      return table('content').whereNotNull('archived_at').orderBy('id').limit(51).offset((page - 1) * 50);
    },
    async history(kind, id) {
      return db('admin_record_events')
        .where({ kind, record_id: String(id) })
        .orderBy('id', 'desc')
        .limit(30);
    },
    async create(kind, body, actor) {
      // Creation uses the same domain checks as editing, but inserts have their
      // own audit event and may also provision a user account or field report.
      // Those multi-step operations use transactions so a partial profile or
      // orphaned report cannot be left behind if a later write fails.
      await assertAdmin(actor);
      if (kind === 'users') {
        const email = clean(body, 'email', 254).toLowerCase(),
          password = clean(body, 'password', 256);
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email === 'system@srca.invalid' || password.length < 12)
          throw new RecordError('Enter a valid email and a password of at least twelve characters.');
        const firstName = clean(body, 'first_name', 100),
          lastName = clean(body, 'last_name', 100);
        if (profileAccounts) {
          if (!createAccount) throw new RecordError('Account creation is unavailable.', 503);
          await createAccount({ email, password, firstName, lastName });
        } else {
          await db('staff_accounts').insert({
            email,
            role: 'user',
            password_hash: await hashPassword(password),
            account_active: true,
            password_reset_required: false,
          });
        }
        await audit(db, kind, email, 'created', actor, 'Created ordinary user account.', {}, await account(email));
        return email;
      }
      if (kind !== 'field' || !actor.userId) throw new RecordError('Use the existing workflow to create this record.');
      const report = reportData(body);
      // PostgreSQL schemas share one connection; keep the field change and audit atomic.
      await fieldDb.transaction(async (trx) => {
        await trx('field_reports').insert({
          id: report.id,
          submitted_by: String(actor.userId),
          payload: JSON.stringify(report.payload),
        });
        await trx
          .withSchema(auditSchema)
          .table('admin_record_events')
          .insert({
            kind,
            record_id: report.id,
            action: 'created',
            actor: actor.email,
            reason: 'Created field report.',
            before: '{}',
            after: JSON.stringify({ payload: report.payload }),
          });
      });
      return report.id;
    },
    async save(kind, id, body, actor) {
      await assertAdmin(actor);
      const connection = connectionFor(kind);
      // The lock serializes sensitive admin writes, while the row lock protects
      // the selected record. Data validation, revision comparison, state update,
      // and audit insertion must commit together; a thrown domain error causes
      // Knex to roll back every statement in this callback.
      return connection.transaction(async (trx) => {
        await trx.raw('SELECT pg_advisory_xact_lock(684203127)');
        await assertAdmin(actor, trx);
        const row = await get(kind, id, trx, true);
        expect(row, body.revision);
        if (row.archived_at) throw new RecordError('Restore the record before editing.', 409);
        const reason = clean(body, 'reason', 1000);
        let changes;
        if (kind === 'users') {
          if (row.legacy)
            throw new RecordError('Legacy accounts have no editable profile. Use User accounts to change roles.');
          changes = {
            first_name: clean(body, 'first_name', 100),
            last_name: clean(body, 'last_name', 100),
            phone: clean(body, 'phone', 40, false) || null,
          };
          await profileAudit(trx, actor);
          await trx.withSchema('srca').table('users').where({ user_id: row.user_id }).update(changes);
        } else if (kind === 'field') {
          const report = reportData(body, id);
          if (!['pending', 'rejected', 'needs_changes'].includes(body.review_state))
            throw new RecordError('Choose pending, rejected, or needs changes. Approval uses the field review screen.');
          changes = {
            payload: JSON.stringify({ ...row.payload, ...report.payload }),
            status: 'pending',
            review_state: body.review_state,
            review_notes: reason,
          };
          await trx('impact_locations')
            .where({ source_reference: 'field:' + id })
            .update({ withdrawn_at: trx.fn.now() });
          await table(kind, trx).where({ id }).update(changes);
        } else if (kind === 'applications') {
          await protectFunding(kind, row, trx);
          const teamMembers = clean(body, 'team_members', 4000)
            .split('\n')
            .map((line) => {
              const [name, ...role] = line.split('|');
              return { name: name.trim(), role: role.join('|').trim() };
            });
          const { errors, data } = validateApplication({
            problemId: Number(row.problem_id),
            teamName: body.team_name,
            institution: body.institution,
            projectTitle: body.project_title,
            summary: body.summary,
            teamMembers,
          });
          if (Object.keys(errors).length) throw new RecordError(Object.values(errors).join(' '));
          changes = {
            team_name: data.teamName,
            institution: data.institution,
            project_title: data.projectTitle,
            summary: data.summary,
            team_members: JSON.stringify(data.teamMembers),
            status: 'submitted',
            updated_at: trx.fn.now(),
          };
          await trx
            .withSchema('srca')
            .table('application_reviews')
            .where({ application_id: id })
            .whereNull('archived_at')
            .update({ archived_at: trx.fn.now() });
          await table(kind, trx).where({ id }).update(changes);
        } else if (kind === 'milestones') {
          await protectFunding(kind, row, trx);
          if (
            await trx
              .withSchema('srca')
              .table('milestone_reports')
              .where({ milestone_id: id })
              .whereNull('archived_at')
              .first()
          )
            throw new RecordError('Preserve milestones that already have reports.', 409);
          const sequence = Number(body.sequence),
            amount = Number(body.funding_amount),
            currency = clean(body, 'currency', 3).toUpperCase();
          const due = clean(body, 'due_date', 10, false);
          if (
            !Number.isSafeInteger(sequence) ||
            sequence < 1 ||
            !Number.isFinite(amount) ||
            amount < 0 ||
            amount > 100000000 ||
            !/^\d+(\.\d{1,2})?$/.test(body.funding_amount) ||
            !/^[A-Z]{3}$/.test(currency) ||
            (due && !validDate(due))
          )
            throw new RecordError('Check the milestone sequence, amount, currency and date.');
          changes = {
            title: clean(body, 'title', 240),
            description: clean(body, 'description', 4000, false),
            sequence,
            funding_amount: amount,
            currency,
            due_date: due || null,
          };
          await table(kind, trx).where({ id }).update(changes);
        } else if (kind === 'reports') {
          await protectFunding(kind, row, trx);
          const report = clean(body, 'report', 12000),
            attachment = clean(body, 'attachment_url', 1000, false);
          if (report.length < 20 || (attachment && !/^https:\/\//i.test(attachment)))
            throw new RecordError(
              'Enter a report of at least twenty characters and an optional HTTPS attachment link.',
            );
          changes = {
            report,
            attachment_url: attachment || null,
            status: 'submitted',
            reviewer_user_id: null,
            reviewer_notes: null,
            reviewed_at: null,
          };
          await table(kind, trx).where({ id }).update(changes);
          await trx
            .withSchema('srca')
            .table('application_milestones')
            .where({ id: row.milestone_id })
            .update({ status: 'report_submitted', reviewer_user_id: null, reviewer_notes: null });
        } else throw new RecordError('Use the linked editor to edit this record.');
        const after = await get(kind, id, trx);
        if (kind === 'field')
          await trx
            .withSchema(auditSchema)
            .table('admin_record_events')
            .insert({
              kind,
              record_id: id,
              action: 'updated',
              actor: actor.email,
              reason,
              before: JSON.stringify(safe(row)),
              after: JSON.stringify(safe(after)),
            });
        else await audit(trx, kind, id, 'updated', actor, reason, row, after);
      });
    },
    async changeEmail(id, body, actor) {
      const email = clean(body, 'email', 254).toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email === 'system@srca.invalid') throw new RecordError('Enter a valid email address.');
      const reason = clean(body, 'reason', 1000);
      if (email === id) throw new RecordError('Enter a different email address.');
      try {
        await db.transaction(async trx => {
          await trx.raw('SELECT pg_advisory_xact_lock(684203127)');
          await assertAdmin(actor, trx);
          const row = await account(id, trx);
          expect(row, body.revision);
          if (await trx('staff_accounts').whereRaw('lower(email) = ?', [email]).first() ||
              (profileAccounts && await trx.withSchema('srca').table('users').whereRaw('lower(email) = ?', [email]).first()))
            throw new RecordError('An account already uses that email.', 409);
          const has = name => trx.schema.withSchema(auditSchema).hasTable(name);
          if (await has('donor_gifts') && await trx('donor_gifts').whereRaw('lower(donor_email) = ?', [email]).first())
            throw new RecordError('That email has existing donor records. Resolve the records before changing this email.', 409);
          if (await has('account_preferences') && await trx('account_preferences').whereRaw('lower(email) = ?', [email]).first())
            throw new RecordError('That email has existing account preferences.', 409);
          const credential = await trx('staff_accounts').where({ email: id }).forUpdate().first();
          if (credential) {
            // Unknown cascading references must not be silently deleted or detached.
            const references = await trx.raw(`SELECT n.nspname AS schema_name, r.relname AS table_name
              FROM pg_constraint c JOIN pg_class r ON r.oid = c.conrelid
              JOIN pg_namespace n ON n.oid = r.relnamespace
              WHERE c.contype = 'f' AND c.confrelid = ?::regclass AND c.confdeltype IN ('c', 'n', 'd')`, [auditSchema + '.staff_accounts']);
            if (references.rows.some(ref => ref.schema_name !== auditSchema || !['contact_inquiries', 'crm_notes'].includes(ref.table_name)))
              throw new RecordError('This account has database links that require review before changing its email.', 409);
            let secret = credential.mfa_secret;
            if (secret) {
              const key = provisioningKey();
              secret = encryptSecret(decryptSecret(secret, key, id), key, email);
            }
            await trx('staff_accounts').insert({ ...credential, email, mfa_secret: secret });
            if (await has('contact_inquiries')) await trx('contact_inquiries').where({ owner_email: id }).update({ owner_email: email });
            if (await has('crm_notes')) await trx('crm_notes').where({ author_email: id }).update({ author_email: email });
            if (await has('crm_mail')) await trx('crm_mail').where({ recipient: id, kind: 'assignment' }).update({ recipient: email });
            await trx('staff_accounts').where({ email: id }).delete();
          }
          if (!row.legacy) {
            await profileAudit(trx, actor);
            await trx.withSchema('srca').table('users').where({ user_id: row.user_id }).update({ email });
          }
          if (await has('account_preferences')) await trx('account_preferences').where({ email: id }).update({ email });
          if (await has('donor_gifts')) await trx('donor_gifts').whereRaw('lower(donor_email) = ?', [id]).update({ donor_email: email });
          await trx('admin_record_events').where({ kind: 'users', record_id: id }).update({ record_id: email });
          await audit(trx, 'users', email, 'email_changed', actor, reason, row, await account(email, trx));
        });
      } catch (error) {
        if (error.code === '23505') throw new RecordError('An account already uses that email.', 409);
        if (error.code === '23503') throw new RecordError('This email has database links that could not be safely updated.', 409);
        throw error;
      }
      return email;
    },
    async resetPassword(id, body, actor) {
      const password = body.password;
      if (typeof password !== 'string' || password.length < 12 || password.length > 256 || password.includes('\0'))
        throw new RecordError('Choose a temporary password of 12?256 characters.');
      if (password !== body.password_confirmation) throw new RecordError('Passwords do not match.');
      const reason = clean(body, 'reason', 1000);
      if (!hashPassword) throw new RecordError('Password reset is unavailable.', 503);
      const passwordHash = await hashPassword(password);
      await db.transaction(async trx => {
        await trx.raw('SELECT pg_advisory_xact_lock(684203127)');
        await assertAdmin(actor, trx);
        const row = await account(id, trx);
        expect(row, body.revision);
        const changed = await trx('staff_accounts').where({ email: id }).update({ password_hash: passwordHash, password_reset_required: true });
        if (!changed) throw new RecordError('This profile has no sign-in account to reset.', 409);
        await audit(trx, 'users', id, 'password_reset', actor, reason, row, row);
      });
    },
    async deleteAccount(id, body, actor) {
      await assertAdmin(actor);
      try {
        await db.transaction(async (trx) => {
          await trx.raw('SELECT pg_advisory_xact_lock(684203127)');
          await assertAdmin(actor, trx);
          const row = await account(id, trx);
          expect(row, body.revision);
          const reason = clean(body, 'reason', 1000);
          await preserveAdmin(id, trx);
          if (!row.legacy) {
            // Avoid silently cascading deletes or nulling attribution in external schemas.
            const cascading = await trx.raw(`SELECT 1 FROM pg_constraint
              WHERE contype = 'f' AND confrelid = 'srca.users'::regclass
                AND confdeltype IN ('c', 'n', 'd') LIMIT 1`);
            if (cascading.rows.length) throw new RecordError('This account cannot be safely deleted because of linked database relationships. Deactivate it instead.', 409);
            const userId = String(row.user_id);
            for (const [name, columns] of [
              ['board_applications', ['applicant_user_id']],
              ['application_reviews', ['reviewer_user_id']],
              ['application_milestones', ['reviewer_user_id']],
              ['milestone_reports', ['submitted_by_user_id', 'reviewer_user_id']],
            ]) {
              const query = trx.withSchema('srca').table(name);
              query.where(function () { for (const column of columns) this.orWhere(column, userId); });
              if (await query.first()) throw new RecordError('This account has linked records. Deactivate it to preserve its history.', 409);
            }
            if (await trx.withSchema('public').table('field_reports').where({ submitted_by: userId }).first())
              throw new RecordError('This account has linked records. Deactivate it to preserve its history.', 409);
            await profileAudit(trx, actor);
            await trx.withSchema('srca').table('users').where({ user_id: row.user_id }).delete();
          }
          await trx('staff_accounts').where({ email: id }).delete();
          await audit(trx, 'users', id, 'deleted', actor, reason, row, {});
        });
      } catch (error) {
        if (error.code === '23503') throw new RecordError('This account has linked records. Deactivate it to preserve its history.', 409);
        throw error;
      }
    },
    async archive(kind, id, body, actor, restore = false) {
      await assertAdmin(actor);
      const connection = connectionFor(kind);
      // Archiving is a reversible status change, not physical deletion. Keeping
      // the row preserves foreign keys and an audit trail; this transaction also
      // enforces rules such as retaining at least one enrolled administrator.
      return connection.transaction(async (trx) => {
        await trx.raw('SELECT pg_advisory_xact_lock(684203127)');
        await assertAdmin(actor, trx);
        const row = await get(kind, id, trx, true);
        expect(row, body.revision);
        const reason = clean(body, 'reason', 1000);
        if (kind === 'users') {
          if (!restore) await preserveAdmin(id, trx);
          if (profileAccounts && !row.legacy) {
            await profileAudit(trx, actor);
            await trx
              .withSchema('srca')
              .table('users')
              .where({ user_id: row.user_id })
              .update({ account_active: restore });
          }
          await trx('staff_accounts').where({ email: id }).update({ account_active: restore });
        } else {
          if (['applications', 'milestones', 'reports'].includes(kind)) await protectFunding(kind, row, trx);
          if (kind === 'reviews') {
            const parent = await trx
              .withSchema('srca')
              .table('board_applications')
              .where({ id: row.application_id })
              .first();
            if (!['submitted', 'under_review'].includes(parent?.status))
              throw new RecordError('Preserve reviews supporting an application decision.', 409);
          }
          const changes = { archived_at: restore ? null : trx.fn.now() };
          if (kind === 'content') {
            const state = structuredClone(row.state);
            state.withdrawn = !restore;
            state.published = null;
            state.generation = (state.generation || 0) + 1;
            state.actions.push({
              kind: restore ? 'restored_from_archive' : 'archived',
              actor: actor.email,
              at: new Date().toISOString(),
            });
            changes.state = JSON.stringify(state);
            changes.public_data = null;
          }
          if (kind === 'ai')
            Object.assign(changes, { status: 'draft', approved_by: null, approved_at: null, version: row.version + 1 });
          if (kind === 'field') {
            Object.assign(changes, { status: 'pending', review_state: 'pending' });
            await trx('impact_locations')
              .where({ source_reference: 'field:' + id })
              .update({ withdrawn_at: trx.fn.now() });
          }
          if (kind === 'reports')
            await trx
              .withSchema('srca')
              .table('application_milestones')
              .where({ id: row.milestone_id })
              .update({ status: 'pending', reviewer_user_id: null, reviewer_notes: null });
          await table(kind, trx).where({ id }).update(changes);
        }
        const after = await get(kind, id, trx);
        if (kind === 'field')
          await trx
            .withSchema(auditSchema)
            .table('admin_record_events')
            .insert({
              kind,
              record_id: id,
              action: restore ? 'restored' : 'archived',
              actor: actor.email,
              reason,
              before: JSON.stringify(safe(row)),
              after: JSON.stringify(safe(after)),
            });
        else
          await audit(
            trx,
            kind,
            id,
            kind === 'users' ? (restore ? 'reactivated' : 'deactivated') : restore ? 'restored' : 'archived',
            actor,
            reason,
            row,
            after,
          );
      });
    },
  };
}
module.exports = { createAdminRecords, RecordError, definitions, revision };
