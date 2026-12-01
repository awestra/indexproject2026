const queues = [
  {
    section: 'crm',
    label: 'Unassigned inquiries',
    records: ['University partnership inquiry', 'Community business partnership idea'],
  },
  {
    section: 'crm',
    label: 'Overdue replies',
    records: ['Follow up on a funding inquiry'],
  },
  {
    section: 'site-management',
    label: 'Drafts awaiting review',
    records: ['Water project results', 'Community workshop story'],
  },
];

function renderAttention(sections, demo) {
  const visibleQueues = queues.filter(queue => sections.includes(queue.section));
  if (!visibleQueues.length) return '';

  return `<section class="section section-soft admin-attention" aria-labelledby="attention-title">
    <div class="container narrow">
      <h2 id="attention-title">Needs attention</h2>
      <p>${demo ? 'Sample records for the dashboard preview.' : 'Live queues will appear here when inquiry tracking and draft review are connected.'}</p>
      <div class="attention-queues">
        ${visibleQueues.map(queue => demo ? `
          <details class="card attention-queue">
            <summary><strong>${queue.label}</strong> <span>${queue.records.length}</span></summary>
            <ul>${queue.records.map(record => `<li>${record}</li>`).join('')}</ul>
          </details>` : `
          <div class="card attention-queue"><strong>${queue.label}</strong></div>`).join('')}
      </div>
    </div>
  </section>`;
}

module.exports = renderAttention;
