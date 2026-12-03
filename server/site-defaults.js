const content = require('../content');

const text = (key, label, max = 4000) => ({ key, label, max });
const title = (key, label) => text(key, label, 160);

const pages = {
  home: { title: 'Home', fields: [text('intro', 'Introduction'), title('location', 'Location')] },
  donate: { title: 'Donate', fields: [title('donateTitle', 'Heading'), text('donationNote', 'Giving information')] },
  about: { title: 'About us', fields: [title('aboutTitle', 'Heading'), text('mission', 'Mission'), text('audience', 'Who we serve'), text('approach', 'How needs are identified')] },
  work: { title: 'Our work', fields: [title('workTitle', 'Heading'), ...content.work.flatMap((_, i) =>
    [title('workTitle' + i, 'Area ' + (i + 1)), text('workDetail' + i, 'Description ' + (i + 1))])] },
  impact: { title: 'Impact', fields: [title('impactTitle', 'Heading'), title('reportingPeriod', 'Reporting period'), text('impactSource', 'Source and reporting note')] },
  involved: { title: 'Get involved', fields: [title('involvedTitle', 'Heading'), ...content.audiences.flatMap((_, i) =>
    [title('audienceTitle' + i, 'Audience ' + (i + 1)), text('audienceDetail' + i, 'Description ' + (i + 1)), title('audienceLink' + i, 'Link label ' + (i + 1))])] },
  next: { title: 'Looking ahead', fields: [title('nextTitle', 'Heading'), text('nextIntro', 'Introduction'), text('nextPlans', 'Plans and pilots')] },
  accountability: { title: 'Accountability', fields: [title('accountabilityTitle', 'Heading'), text('accountability', 'Accountability information'), text('reportsNote', 'Reports and policies note')] },
  contact: { title: 'Get Involved', fields: [title('contactTitle', 'Heading'), text('contactIntro', 'Introduction'), { ...text('contactEmail', 'Public contact email', 254), optional: true, type: 'email' }] },
};

const defaults = {
  ...content,
  donateTitle: 'Support community priorities.',
  aboutTitle: 'Rooted in care. Focused on possibility.',
  workTitle: 'Three connected areas of support',
  impactTitle: 'Practical support, community by community.',
  impactSource: 'Source: SR&C program data. Figures describe reported program reach and do not by themselves measure long-term outcomes.',
  involvedTitle: 'Bring what you do well.',
  nextTitle: 'A job first, then a business.',
  nextIntro: 'After learning that many microloan-supported businesses struggled, SR&C is exploring a job-first approach: build work experience through local employment, then create pathways to business ownership.',
  nextPlans: 'Ideas under consideration include a women-led café or shave ice shop and farming projects. These are pilots in development, not confirmed services. A possible reusable-pad and menstrual-health initiative is also being explored with World Vision.',
  accountabilityTitle: 'Trust is built through openness.',
  reportsNote: 'Reports, financial information, and policies will be published when approved.',
  contactTitle: 'Get Involved',
  contactIntro: 'There are many ways to support families and communities in the Solomon Islands. Choose the way that feels right for you.',
};
content.work.forEach((item, i) => {
  defaults['workTitle' + i] = item.title;
  defaults['workDetail' + i] = item.detail;
});
content.audiences.forEach((item, i) => {
  defaults['audienceTitle' + i] = item.title;
  defaults['audienceDetail' + i] = item.detail;
  defaults['audienceLink' + i] = item.link;
});

const legacyPhotos = new Map(content.homeSlides.map(item => {
  const filename = item.photo.split('/').at(-1);
  return ['legacy:' + filename, filename];
}));

function seedDocuments(now = new Date().toISOString()) {
  function item(id, kind, data, published) {
    const versions = [{ number: 1, data, actor: null, at: now }];
    return { id, kind, state: {
      versions, draft: 1, published: published ? 1 : null, consents: [], actions: [], withdrawn: false,
    }, public_data: published ? data : null };
  }
  return [
    ...Object.entries(pages).map(([id, page]) => item(id, 'page',
      Object.fromEntries(page.fields.map(({ key }) => [key, defaults[key]])), true)),
    ...content.impact.map((result, i) => item('result-' + (i + 1), 'result',
      { title: result.area, body: result.result, order: i }, true)),
    ...content.homeSlides.map((photo, i) => {
      const filename = photo.photo.split('/').at(-1);
      return item('photo-' + (i + 1), 'photo', {
        title: photo.caption, alt: photo.alt, gallery: true, order: i, asset: 'legacy:' + filename,
        children: filename === 'village-children.webp' ? 'yes' : 'unknown',
      }, false);
    }),
  ];
}

function composePublicContent(rows) {
  const data = { ...defaults, impact: [], homeSlides: [], businesses: [], stories: [] };
  const galleryManaged = rows.some(row => row.kind === 'photo' && row.state?.versions?.some(version => version.data?.gallery) &&
    row.state?.actions?.some(event => ['published', 'withdrawn'].includes(event.kind)));
  const photos = new Map();
  const sorted = rows.filter(row => row.public_data && !row.archived_at)
    .sort((a, b) => (a.public_data.order ?? 0) - (b.public_data.order ?? 0) || a.id.localeCompare(b.id));
  for (const { id, kind, public_data: value } of sorted) {
    if (kind === 'page') Object.assign(data, value);
    if (kind === 'result') data.impact.push({ area: value.title, result: value.body });
    if (kind === 'photo') {
      const photo = { photo: '/site-media/' + id, alt: value.alt, caption: value.title };
      photos.set(id, photo);
      if (value.gallery) data.homeSlides.push(photo);
    }
  }
  // The original gallery images are public defaults until staff publish or
  // withdraw their corresponding photo record. Keep untouched defaults when
  // one photo is changed, rather than replacing the whole slideshow.
  for (const row of rows) {
    if (row.kind !== 'photo' || row.public_data || row.archived_at || row.state?.withdrawn ||
        row.state?.actions?.some(event => ['published', 'withdrawn'].includes(event.kind))) continue;
    const asset = row.state?.versions?.[0]?.data?.asset;
    if (!asset?.startsWith('legacy:')) continue;
    const original = content.homeSlides.find(slide => slide.photo.split('/').at(-1) === asset.slice(7));
    if (original) data.homeSlides.push(original);
  }
  for (const { kind, public_data: value } of sorted) {
    if (kind === 'business' || kind === 'story') {
      data[kind === 'business' ? 'businesses' : 'stories'].push({
        title: value.title, body: value.body, image: photos.get(value.photoId),
      });
    }
  }
  data.work = content.work.map((_, i) => ({ title: data['workTitle' + i], detail: data['workDetail' + i] }));
  data.audiences = content.audiences.map((_, i) => ({
    title: data['audienceTitle' + i], detail: data['audienceDetail' + i], link: data['audienceLink' + i],
  }));
  if (!galleryManaged && !data.homeSlides.length) data.homeSlides = content.homeSlides;
  data.galleryManaged = galleryManaged;
  return data;
}

module.exports = { pages, seedDocuments, composePublicContent, legacyPhotos };
