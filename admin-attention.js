// Render the role-aware dashboard queue from server-provided counts.
function renderAttention({ crm, drafts, role, reports }) {
  // Personal and overdue CRM work is visible to all staff; unassigned work and
  // field-report review are added only when the caller has admin privileges.
  const queues = [
    { title: 'My follow-ups', url: '/crm/follow-ups', count: crm?.mine },
    { title: 'Overdue replies', url: '/crm?overdue=1', count: crm?.overdue },
  ];
  if (role === 'admin') {
    queues.push({ title: 'Unassigned inquiries', url: '/crm/unassigned', count: crm?.unassigned });
  }
  queues.push({ title: 'Drafts awaiting review', url: '/site-management?view=drafts', count: drafts });
  if (role === 'admin' && reports) queues.push({ title: 'Review field reports', url: '/admin/field-reports' });
  return `<section class="dashboard-panel dashboard-attention" aria-labelledby="attention-title">
    <header class="dashboard-panel-header dashboard-directory-header"><h2 id="attention-title">Needs attention</h2>
      <a class="dashboard-text-link" href="/crm#monthly-summary">Monthly CRM summary</a></header>
    <ul class="dashboard-queue">
      ${queues.map(({ title, url, count }) => `<li>
        <a href="${url}" class="dashboard-queue-link"${count === undefined ? '' : ` aria-label="${title} (${count})"`}>
          <strong>${title}</strong>
          ${count === undefined ? '' : `<span class="dashboard-count" aria-hidden="true">${count}</span>`}
          <span class="dashboard-arrow" aria-hidden="true">&rsaquo;</span>
        </a>
      </li>`).join('')}
    </ul>
  </section>`;
}

module.exports = renderAttention;
