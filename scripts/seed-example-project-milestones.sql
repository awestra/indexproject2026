-- Populate the four published example projects with milestone timeline records.
-- Run after the project milestone migration and the in-progress status migration.
-- Existing milestones keep their titles, dates, and descriptions; their statuses
-- are set by date order to completed, in progress, then planned. Example rows are
-- inserted only for a sample project that has no milestones yet.

BEGIN;

DO $$
BEGIN
  IF to_regclass('srca.project_milestones') IS NULL THEN
    RAISE EXCEPTION 'srca.project_milestones does not exist; run the project milestone migration first.';
  END IF;
END;
$$;

WITH sample_projects AS (
  SELECT id
  FROM srca.site_content
  WHERE kind = 'project' AND published = TRUE
    AND slug IN (
      'sample-gizo-rainwater-harvesting',
      'sample-honiara-sanitation-upgrades',
      'sample-malaita-school-garden',
      'sample-guadalcanal-home-repairs'
    )
), ranked AS (
  SELECT m.id,
         row_number() OVER (PARTITION BY m.project_id ORDER BY m.milestone_date, m.sort_order, m.id) AS position
  FROM srca.project_milestones m
  JOIN sample_projects p ON p.id = m.project_id
)
UPDATE srca.project_milestones m
SET status = CASE
  WHEN ranked.position = 1 THEN 'completed'
  WHEN ranked.position = 2 THEN 'in_progress'
  ELSE 'planned'
END
FROM ranked
WHERE ranked.id = m.id;

WITH examples(project_slug, title, milestone_date, status, description, sort_order) AS (
  VALUES
    ('sample-gizo-rainwater-harvesting', 'Confirm household water and storage needs', DATE '2026-06-30', 'completed', 'Household visits recorded water access needs and identified suitable storage priorities.', 1),
    ('sample-gizo-rainwater-harvesting', 'Check roof catchments and tank locations', DATE '2027-01-31', 'in_progress', 'Review roof condition, drainage, and safe tank placement with participating households.', 2),
    ('sample-gizo-rainwater-harvesting', 'Install storage and agree maintenance plans', DATE '2027-05-31', 'planned', 'Coordinate installation and confirm maintenance responsibilities with household members.', 3),

    ('sample-honiara-sanitation-upgrades', 'Complete household sanitation assessments', DATE '2026-08-31', 'completed', 'Initial visits documented household priorities and existing sanitation conditions.', 1),
    ('sample-honiara-sanitation-upgrades', 'Agree priority upgrades with households', DATE '2027-02-28', 'in_progress', 'Confirm practical upgrade options, materials, and timing with participating households.', 2),
    ('sample-honiara-sanitation-upgrades', 'Complete upgrades and follow-up visits', DATE '2027-06-30', 'planned', 'Carry out agreed improvements and check that facilities remain safe and usable.', 3),

    ('sample-malaita-school-garden', 'Select the garden site and prepare the soil', DATE '2026-09-30', 'completed', 'The school community selected a site and prepared it for planting.', 1),
    ('sample-malaita-school-garden', 'Plant seasonal crops and organize shared tools', DATE '2027-02-28', 'in_progress', 'Plant locally suitable crops and set up a shared schedule for garden care.', 2),
    ('sample-malaita-school-garden', 'Review harvests and student participation', DATE '2027-06-30', 'planned', 'Review harvest records, garden upkeep, and student participation with the school.', 3),

    ('sample-guadalcanal-home-repairs', 'Assess priority safety and weather-protection repairs', DATE '2026-10-31', 'completed', 'Household visits identified priority repairs and documented the work needed.', 1),
    ('sample-guadalcanal-home-repairs', 'Plan repairs with local work crews and residents', DATE '2027-03-31', 'in_progress', 'Confirm repair scope, materials, crew availability, and timing with residents.', 2),
    ('sample-guadalcanal-home-repairs', 'Complete priority household repairs', DATE '2027-06-30', 'planned', 'Carry out agreed repairs and document completed work with each household.', 3),
    ('sample-guadalcanal-home-repairs', 'Conduct household follow-up checks', DATE '2027-09-30', 'planned', 'Check repair condition with residents and record any follow-up work required.', 4)
), targets AS (
  SELECT c.id AS project_id, c.slug AS project_slug, e.title,
         e.milestone_date, e.status, e.description, e.sort_order
  FROM examples e
  JOIN srca.site_content c
    ON c.slug = e.project_slug
   AND c.kind = 'project'
   AND c.published = TRUE
), inserted AS (
  INSERT INTO srca.project_milestones
    (project_id, title, milestone_date, status, description, sort_order)
  SELECT t.project_id, t.title, t.milestone_date, t.status, t.description, t.sort_order
  FROM targets t
  WHERE NOT EXISTS (
    SELECT 1
    FROM srca.project_milestones existing
    WHERE existing.project_id = t.project_id
  )
  RETURNING project_id, title, milestone_date, status
)
SELECT c.slug AS project_slug, m.title, m.milestone_date, m.status
FROM srca.project_milestones m
JOIN srca.site_content c ON c.id = m.project_id
WHERE c.kind = 'project' AND c.published = TRUE
  AND c.slug IN (
    'sample-gizo-rainwater-harvesting',
    'sample-honiara-sanitation-upgrades',
    'sample-malaita-school-garden',
    'sample-guadalcanal-home-repairs'
  )
ORDER BY c.slug, m.milestone_date, m.sort_order;

COMMIT;
