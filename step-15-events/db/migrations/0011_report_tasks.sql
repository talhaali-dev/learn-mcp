ALTER TABLE reports ADD COLUMN end_year integer CHECK (end_year BETWEEN 2000 AND 2100);
UPDATE reports SET end_year = report_year;
ALTER TABLE reports ALTER COLUMN end_year SET NOT NULL;
ALTER TABLE reports ADD COLUMN task_mode boolean NOT NULL DEFAULT false;
ALTER TABLE reports ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE reports DROP CONSTRAINT reports_state_check;
ALTER TABLE reports ADD CONSTRAINT reports_state_check
  CHECK (state IN ('running', 'input_required', 'awaiting_approval', 'published', 'refused', 'cancelled'));
