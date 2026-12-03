const workspaces = require('../admin-drafts');
const renderAttention = require('../admin-attention');

const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);
const capitalize = text => text[0].toUpperCase() + text.slice(1);

// Render the shared authenticated shell. `sections` is the server-authorized
// navigation allow-list, so links are not inferred from role labels in HTML.
function renderStaffLayout({ sections, account, token, demo, active, title, content }) {
  const { role, email } = account;
  const shortTitles = { 'staff-access': 'Staff access', consent: 'Consent' };
  const available = sections.filter(section => section !== 'staff-access' && section !== 'consent');
  const sideSections = available;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#f6f8f7">
  <title>${escape(title)} | Solomon Rise &amp; Care Association</title>
  <link rel="stylesheet" href="/styles.css">
  <link rel="stylesheet" href="/admin-dashboard.css">
  <script src="/site-workspace.js" defer></script>
</head>
<body class="dashboard">
  <a class="skip" href="#main">Skip to main content</a>
  <div class="dashboard-layout">
    <aside class="dashboard-rail">
      <a class="dashboard-brand" href="/admin" aria-label="Solomon Rise and Care Association dashboard"><img src="/images/srca-logo.png" alt="Solomon Rise and Care Association"></a>
      <nav class="dashboard-navigation" aria-label="Staff navigation">
        <a href="/admin"${active ? '' : ' aria-current="page"'}>Overview</a>
        ${sideSections.map(id => {
          const href = id === 'staff-access' ? '/admin#staff-access' : workspaces[id].href;
          return `<a href="${href}"${active === id ? ' aria-current="page"' : ''}>${shortTitles[id] || workspaces[id].title}</a>`;
        }).join('')}
        ${['admin', 'editor'].includes(role) ? `<a href="/admin/applications"${active === 'applications' ? ' aria-current="page"' : ''}>Student applications</a>` : ''}
        ${['admin', 'editor'].includes(role) ? `<a href="/admin/ai"${active === 'ai' ? ' aria-current="page"' : ''}>AI review</a>` : ''}
        ${role === 'admin' ? `<a href="/admin/field-reports"${active === 'field' ? ' aria-current="page"' : ''}>Field reports</a>` : ''}
        ${role === 'admin' ? `<a href="/admin/okr"${active === 'okr' ? ' aria-current="page"' : ''}>Goals &amp; metrics</a>` : ''}
        ${role === 'admin' ? `<a href="/admin/records"${active === 'records' ? ' aria-current="page"' : ''}>User accounts</a>` : ''}
      </nav>
      <a class="dashboard-public-link" href="/">View public site <span aria-hidden="true">&#8599;</span></a>
    </aside>
    <div class="dashboard-workspace">
      <header class="dashboard-topbar">
        <span class="dashboard-topbar-label">Staff workspace${demo ? ' / Demo' : ''}</span>
        <details class="dashboard-account">
          <summary><span class="dashboard-avatar" aria-hidden="true">${escape((email || role).slice(0, 1).toUpperCase())}</span>
            <span class="dashboard-account-label"><strong>${escape(email)}</strong><small>${capitalize(role)}</small></span>
            <span class="dashboard-chevron" aria-hidden="true"></span>
          </summary>
          <div class="dashboard-account-menu">
            ${demo ? `<form action="/staff/demo-role" method="post">
              <input type="hidden" name="token" value="${escape(token)}">
              <label for="dashboard-preview-role">Preview role</label>
              <select id="dashboard-preview-role" name="role">${['admin', 'editor', 'viewer'].map(value =>
                `<option value="${value}"${value === role ? ' selected' : ''}>${capitalize(value)}</option>`).join('')}</select>
              <button class="dashboard-button dashboard-button-secondary" type="submit">Switch role</button>
            </form>` : ''}
            <form action="/staff/logout" method="post">
              <input type="hidden" name="token" value="${escape(token)}">
              <button class="dashboard-logout" type="submit">Log out</button>
            </form>
          </div>
        </details>
      </header>
      <main class="dashboard-main" id="main">${content}</main>
    </div>
  </div>
</body>
</html>`;
}

// Compose the dashboard landing page from independently loaded work queues.
function renderDashboard({ sections, account, token, demo, crm, drafts, directory, reports }) {
  const { role } = account;
  return renderStaffLayout({
    sections, account, token, demo, title: 'Admin dashboard',
    content: `<div class="dashboard-heading">
          <h1>Dashboard</h1>
          ${role === 'viewer' ? '<a class="dashboard-button" href="/site-management">View site content <span aria-hidden="true">&#8599;</span></a>' : ''}
        </div>
        ${role === 'viewer' ? '' : renderAttention({ crm, drafts, role, reports })}
        ${directory}`,
  });
}

// Wrap a focused admin workspace in the same shell and account controls.
function renderWorkspace({ title, body, ...layout }) {
  return renderStaffLayout({
    ...layout, title,
    content: `<div class="dashboard-heading workspace-heading"><h1>${escape(title)}</h1></div>
      <div class="crm workspace-content">${body}</div>`,
  });
}

module.exports = { renderDashboard, renderWorkspace };
