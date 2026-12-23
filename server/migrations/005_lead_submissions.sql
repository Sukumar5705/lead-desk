-- Store the canonical lead for each submission ID.

CREATE TABLE lead_submissions (
  submission_id TEXT PRIMARY KEY NOT NULL,
  lead_id INTEGER NOT NULL REFERENCES leads(id)
);

-- Existing duplicate records may contain notes
-- or other historical data.
-- Preserve those records and use the earliest
-- lead ID for future retries.

INSERT INTO lead_submissions (submission_id, lead_id)
SELECT submission_id, MIN(id)
FROM leads
WHERE submission_id IS NOT NULL
  AND trim(submission_id) <> ''
GROUP BY submission_id;