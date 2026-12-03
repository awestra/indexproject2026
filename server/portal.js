const SITE_KINDS = new Set(['page', 'pillar', 'result', 'story', 'business', 'project', 'leadership', 'partner', 'report', 'contact', 'university_problem']);
const APPLICATION_STATUSES = new Set(['submitted', 'under_review', 'approved', 'declined', 'active', 'completed']);
const REPORT_STATUSES = new Set(['submitted', 'needs_changes', 'approved']);

const clean = value => typeof value === 'string' ? value.trim() : '';

function validateContent(input = {}) {
  const errors = {};
  const kind = clean(input.kind);
  const slug = clean(input.slug).toLowerCase();
  const title = clean(input.title);
  const body = input.body && typeof input.body === 'object' && !Array.isArray(input.body) ? input.body : {};
  if (!SITE_KINDS.has(kind)) errors.kind = 'Choose a supported content type.';
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 160) errors.slug = 'Use a short lowercase URL name.';
  if (!title || title.length > 240) errors.title = 'Enter a title of 1–240 characters.';
  const latitude = input.latitude === '' || input.latitude == null ? null : Number(input.latitude);
  const longitude = input.longitude === '' || input.longitude == null ? null : Number(input.longitude);
  if (latitude != null && (!Number.isFinite(latitude) || latitude < -90 || latitude > 90)) errors.latitude = 'Enter a valid latitude.';
  if (longitude != null && (!Number.isFinite(longitude) || longitude < -180 || longitude > 180)) errors.longitude = 'Enter a valid longitude.';
  if (['business', 'project'].includes(kind) && ((latitude == null) !== (longitude == null) || (latitude != null && (latitude < -12.5 || latitude > -4 || longitude < 154.5 || longitude > 170.5)))) {
    errors.location = 'Business and project map coordinates must both be in the Solomon Islands.';
  }
  if (kind === 'university_problem' && input.published) {
    const rubric = Array.isArray(body.rubric) ? body.rubric : [];
    const ids = rubric.map(item => clean(item?.id));
    if (!clean(body.summary || body.description)) errors.summary = 'Add a public problem summary before publishing.';
    if (!rubric.length || rubric.length > 12 || ids.some(id => !/^[a-z0-9-]{1,60}$/.test(id)) || new Set(ids).size !== ids.length ||
        rubric.some(item => !clean(item?.label || item?.name) || !Number.isFinite(Number(item?.maxScore)) || Number(item.maxScore) < 1 || Number(item.maxScore) > 10)) {
      errors.rubric = 'A published problem needs 1–12 unique rubric criteria with a label and maximum score from 1–10.';
    }
  }
  if (kind === 'report' && input.published && !/^(https:\/\/|\/(?!\/))/i.test(clean(body.url))) {
    errors.url = 'Published reports need a site path or HTTPS document link.';
  }
  return {
    errors,
    data: {
      kind, slug, title, body,
      published: input.published === true || input.published === 'true',
      sort_order: Number.isFinite(Number(input.sort_order)) ? Math.trunc(Number(input.sort_order)) : 0,
      latitude, longitude,
    },
  };
}

function validateProjectMilestones(input) {
  if (input == null) return { errors: {}, data: [] };
  if (!Array.isArray(input) || input.length > 100) return { errors: { milestones: 'Add no more than 100 milestones.' }, data: [] };
  const errors = {};
  const data = input.map((item, index) => {
    const title = clean(item?.title);
    const date = clean(item?.date);
    const status = clean(item?.status);
    const description = clean(item?.description);
    if (!title || title.length > 200) errors.milestones = 'Each milestone needs a title of 1–200 characters.';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) errors.milestones = 'Each milestone needs a valid date in YYYY-MM-DD format.';
    if (!['planned', 'in_progress', 'completed'].includes(status)) errors.milestones = 'Milestone status must be planned, in progress, or completed.';
    if (description.length > 2000) errors.milestones = 'Milestone descriptions must be 2,000 characters or fewer.';
    return { title, date, status, description, sort_order: index };
  });
  return { errors, data };
}

function validateApplication(input = {}) {
  const errors = {};
  const teamName = clean(input.teamName);
  const institution = clean(input.institution);
  const projectTitle = clean(input.projectTitle);
  const summary = clean(input.summary);
  const teamMembers = Array.isArray(input.teamMembers)
    ? input.teamMembers.map(member => ({ name: clean(member?.name), role: clean(member?.role) })).filter(member => member.name || member.role)
    : [];
  const problemId = Number(input.problemId);
  if (!Number.isSafeInteger(problemId) || problemId < 1) errors.problemId = 'Choose an open problem.';
  if (!teamName || teamName.length > 200) errors.teamName = 'Enter a team name.';
  if (!institution || institution.length > 240) errors.institution = 'Enter your university or institution.';
  if (!projectTitle || projectTitle.length > 240) errors.projectTitle = 'Enter an application title.';
  if (summary.length < 50 || summary.length > 10000) errors.summary = 'Write a project summary of 50–10,000 characters.';
  if (!teamMembers.length || teamMembers.length > 12 || teamMembers.some(member => !member.name || member.name.length > 200 || member.role.length > 120)) {
    errors.teamMembers = 'Add 1–12 team members with names and roles.';
  }
  return { errors, data: { problemId, teamName, institution, projectTitle, summary, teamMembers } };
}

function createPortalRepository(db) {
  // The repository separates the board's public content projection from private
  // applicant/reviewer data. Routes perform HTTP authorization; this module
  // centralizes Knex table access, joins, and workflow writes against the board
  // schema so the same persistence rules apply to every caller.
  const table = name => db.withSchema('srca').table(name);
  const projectMilestones = async ids => {
    if (!ids.length) return new Map();
    let rows;
    try {
      rows = await table('project_milestones').select('id', 'project_id', 'title', 'status', 'description', db.raw('milestone_date::text AS date'))
        .whereIn('project_id', ids).orderBy('milestone_date').orderBy('sort_order');
    } catch (error) {
      // Keep published content available during rollout before the milestone migration has run.
      if (error.code === '42P01') return new Map();
      throw error;
    }
    const result = new Map();
    for (const row of rows) {
      const list = result.get(String(row.project_id)) || [];
      list.push({ id: String(row.id), title: row.title, date: row.date, status: row.status, description: row.description });
      result.set(String(row.project_id), list);
    }
    return result;
  };
  const applicantContact = async userId => {
    const user = await table('users').whereRaw('user_id::text = ?', [String(userId)]).first('first_name', 'last_name', 'email');
    return user ? { applicant_name: [user.first_name, user.last_name].filter(Boolean).join(' '), applicant_email: user.email } : {};
  };
  return {
    async publicContent() {
      const rows = await table('site_content').where({ published: true }).orderBy('sort_order').orderBy('title');
      const result = rows.reduce((result, row) => {
        const body = { ...(row.body || {}) };
        delete body._sampleSeed;
        delete body._presentationCleanup;
        delete body._projectDetailsCleanup;
        (result[row.kind] ||= []).push({ id: String(row.id), slug: row.slug, title: row.title, body, ...body,
          latitude: row.latitude == null ? null : Number(row.latitude), longitude: row.longitude == null ? null : Number(row.longitude) });
        return result;
      }, {});
      const milestones = await projectMilestones(rows.filter(row => row.kind === 'project').map(row => row.id));
      for (const project of result.project || []) project.milestones = milestones.get(project.id) || [];
      return result;
    },
    async problems() {
      const rows = await table('site_content').select('id', 'slug', 'title', 'body').where({ kind: 'university_problem', published: true }).orderBy('sort_order').orderBy('title');
      return rows.map(row => {
        const body = { ...(row.body || {}) };
        delete body._sampleSeed;
        delete body._presentationCleanup;
        delete body._projectDetailsCleanup;
        return { ...row, body };
      });
    },
    async isOpenProblem(id) {
      return Boolean(await table('site_content').where({ id, kind: 'university_problem', published: true }).first('id'));
    },
    async contentRows() {
      const rows = await table('site_content').select('*').orderBy('kind').orderBy('sort_order').orderBy('title');
      const content = rows.map(row => {
        const body = { ...(row.body || {}) };
        delete body._sampleSeed;
        delete body._presentationCleanup;
        delete body._projectDetailsCleanup;
        return { ...row, body };
      });
      const milestones = await projectMilestones(content.filter(row => row.kind === 'project').map(row => row.id));
      return content.map(row => row.kind === 'project' ? { ...row, milestones: milestones.get(String(row.id)) || [] } : row);
    },
    async saveContent(id, data, milestones = null) {
      // Upsert semantics are explicit: an ID means update one existing row,
      // while a missing ID inserts and lets PostgreSQL uniqueness constraints
      // reject duplicate slugs. The route maps that constraint to HTTP 409.
      return db.transaction(async trx => {
        const target = trx.withSchema('srca').table('site_content');
        const values = { ...data, updated_at: db.fn.now() };
        let row;
        if (id) [row] = await target.where({ id }).update(values).returning('*');
        else [row] = await target.insert(values).returning('*');
        if (row.kind === 'project' && Array.isArray(milestones)) {
          const records = trx.withSchema('srca').table('project_milestones');
          await records.where({ project_id: row.id }).del();
          if (milestones.length) await records.insert(milestones.map(item => ({ ...item, project_id: row.id, milestone_date: item.date, updated_at: db.fn.now() })));
        }
        return row;
      });
    },
    async deleteContent(id) {
      // This is a physical delete only for content with no dependent application
      // history. Foreign-key constraints are intentionally allowed to reject the
      // operation when students have applied; the route then recommends unpublishing.
      return table('site_content').where({ id }).del();
    },
    async createApplication(userId, data) {
      // Recheck publication immediately before insertion. The browser may have
      // loaded an open problem that staff unpublished before the team submits;
      // checking the current row prevents a stale form from creating an invalid
      // application. The applicant user ID is stored as the ownership boundary.
      const problem = await table('site_content').where({ id: data.problemId, kind: 'university_problem', published: true }).first();
      if (!problem) return { missingProblem: true };
      const [row] = await table('board_applications').insert({
        problem_id: data.problemId, applicant_user_id: String(userId), team_name: data.teamName,
        institution: data.institution, project_title: data.projectTitle, summary: data.summary,
        team_members: JSON.stringify(data.teamMembers),
      }).returning('*');
      return { row };
    },
    async myApplications(userId) {
      const applications = await table('board_applications as a').join('site_content as p', 'a.problem_id', 'p.id')
        .select('a.*', 'p.title as problem_title', 'p.slug as problem_slug')
        .where('a.applicant_user_id', String(userId)).whereRaw("to_jsonb(a)->>'archived_at' IS NULL").orderBy('a.submitted_at', 'desc');
      return Promise.all(applications.map(async application => ({
        ...application,
        milestones: await this.milestones(application.id),
        reports: await this.reports(application.id),
      })));
    },
    async applications() {
      const applications = await table('board_applications as a').join('site_content as p', 'a.problem_id', 'p.id')
        .select('a.*', 'p.title as problem_title', 'p.body as problem_body').whereRaw("to_jsonb(a)->>'archived_at' IS NULL").orderBy('a.submitted_at', 'desc');
      return Promise.all(applications.map(async application => ({ ...application, ...(await applicantContact(application.applicant_user_id)) })));
    },
    async application(id) {
      const application = await table('board_applications as a').join('site_content as p', 'a.problem_id', 'p.id')
        .select('a.*', 'p.title as problem_title', 'p.body as problem_body').where('a.id', id).whereRaw("to_jsonb(a)->>'archived_at' IS NULL").first();
      return application ? { ...application, ...(await applicantContact(application.applicant_user_id)) } : null;
    },
    async updateApplication(id, values) {
      const [row] = await table('board_applications').where({ id }).update({ ...values, updated_at: db.fn.now() }).returning('*');
      return row;
    },
    async saveReview(applicationId, reviewerId, scores, comments) {
      // A reviewer has one current rubric per application. PostgreSQL's unique
      // conflict target turns repeat saves into updates, avoiding duplicate
      // review rows while retaining the latest scoring and timestamp.
      const [row] = await table('application_reviews').insert({
        application_id: applicationId, reviewer_user_id: String(reviewerId), scores: JSON.stringify(scores), comments,
        updated_at: db.fn.now(),archived_at:null,
      }).onConflict(['application_id', 'reviewer_user_id']).merge(['scores', 'comments', 'updated_at','archived_at']).returning('*');
      return row;
    },
    async reviews(applicationId) {
      return table('application_reviews').where({ application_id: applicationId }).whereRaw("to_jsonb(application_reviews)->>'archived_at' IS NULL").orderBy('updated_at', 'desc');
    },
    async milestones(applicationId) {
      return table('application_milestones').where({ application_id: applicationId }).whereRaw("to_jsonb(application_milestones)->>'archived_at' IS NULL").orderBy('sequence');
    },
    async saveMilestone(applicationId, input) {
      // Milestones are append-created through this workflow. Editing existing
      // funding records goes through the admin record editor's revision check so
      // a released or reported amount cannot be changed by this simpler insert.
      const values = {
        application_id: applicationId, sequence: Number(input.sequence), title: clean(input.title),
        description: clean(input.description), funding_amount: Number(input.fundingAmount || 0),
        currency: clean(input.currency).toUpperCase() || 'SBD',
        due_date: input.dueDate || null,
      };
      if (input.id) {
        throw new Error('Use Manage records to edit milestones with a revision check.');
      }
      const [row] = await table('application_milestones').insert(values).returning('*');
      return row;
    },
    async submitReport(milestoneId, userId, report, attachmentUrl) {
      const [row] = await table('milestone_reports').insert({
        milestone_id: milestoneId, submitted_by_user_id: String(userId), report, attachment_url: attachmentUrl || null,
      }).returning('*');
      await table('application_milestones').where({ id: milestoneId }).update({ status: 'report_submitted' });
      return row;
    },
    async reports(applicationId) {
      return table('milestone_reports as r').join('application_milestones as m', 'r.milestone_id', 'm.id')
        .select('r.*', 'm.application_id', 'm.title as milestone_title', 'm.sequence')
        .where('m.application_id', applicationId).whereRaw("to_jsonb(r)->>'archived_at' IS NULL AND to_jsonb(m)->>'archived_at' IS NULL").orderBy('m.sequence').orderBy('r.submitted_at');
    },
    async reviewReport(reportId, reviewerId, status, notes) {
      // Reviewing a report changes both that report and its milestone's workflow
      // state. Lock both rows and commit both updates together so a funding
      // release or another review cannot race against a partially applied result.
      return db.transaction(async trx=>{
        const report=await trx.withSchema('srca').table('milestone_reports').where({id:reportId}).forUpdate().first();
        if(!report||report.archived_at) return;
        const milestone=await trx.withSchema('srca').table('application_milestones').where({id:report.milestone_id}).forUpdate().first();
        const application=milestone&&await trx.withSchema('srca').table('board_applications').where({id:milestone.application_id}).first();
        if(!milestone||milestone.archived_at||milestone.released_at||milestone.status==='released'||application?.archived_at) return;
        const [updated]=await trx.withSchema('srca').table('milestone_reports').where({id:reportId}).update({
          status,reviewer_user_id:String(reviewerId),reviewer_notes:notes,reviewed_at:trx.fn.now(),
        }).returning('*');
        await trx.withSchema('srca').table('application_milestones').where({id:report.milestone_id}).update({
          status:status==='approved'?'approved':status==='needs_changes'?'needs_changes':'report_submitted',reviewer_user_id:String(reviewerId),reviewer_notes:notes,
        });
        return updated;
      });
    },
    async releaseMilestone(id, reference) {
      const [row] = await table('application_milestones').where({ id, status: 'approved' }).whereNull('archived_at')
        .whereIn('application_id',table('board_applications').select('id').whereNull('archived_at').whereIn('status',['approved','active'])).update({
        status: 'released', released_at: db.fn.now(), release_reference: reference,
      }).returning('*');
      return row;
    },
    async findMilestoneForApplicant(id, userId) {
      return table('application_milestones as m').join('board_applications as a', 'm.application_id', 'a.id')
        .where('m.id', id).andWhere('a.applicant_user_id', String(userId))
        .whereRaw("to_jsonb(m)->>'archived_at' IS NULL AND to_jsonb(a)->>'archived_at' IS NULL").first('m.*', 'a.status as application_status');
    },
  };
}

module.exports = {
  SITE_KINDS, APPLICATION_STATUSES, REPORT_STATUSES,
  validateContent, validateProjectMilestones, validateApplication, createPortalRepository,
};
