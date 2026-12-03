// Render shared workspace tabs and expose the active state accessibly.
function siteNavigation(active) {
  return `<nav class="workspace-tabs site-section-tabs" aria-label="Site management sections">
    <a href="/site-management" data-site-section${active === 'management' ? ' aria-current="page"' : ''}>Site management</a>
    <a href="/admin/site-content" data-site-section${active === 'content' ? ' aria-current="page"' : ''}>Public site content</a>
  </nav>`;
}

module.exports = { siteNavigation };
