# Lead Desk — Incident Investigation Report

## Incident 01: Missing Leads in the Daily Summary

### Reported Issue

Leads received late at night were reported missing
from the following morning's daily summary.

### Investigation

Reviewed the production configuration in README.md,
the lead timestamp format in 001_init.sql and
the reporting-window calculation in
server/lib/digest.js.

The application stores lead creation timestamps
in UTC, while the daily summary is expected to
cover the previous calendar day in IST.

Tested the digest API using a fixed clock and
lead timestamps at the beginning and end of the
reporting day under UTC and Asia/Kolkata
runtime timezones.

### Root Cause

The start of the reporting window was constructed
without an explicit timezone offset, causing
JavaScript to interpret it using the server's
local timezone.

The end of the reporting window explicitly used
the IST offset (+05:30).

This inconsistency resulted in an incorrect
reporting window when the server ran in UTC.

The reproduced failure specifically excluded
leads received during the early hours of the
previous IST day. Late-night leads were included
in the tested scenario.

### Fix Implemented

Updated the start timestamp in digestWindow()
to explicitly use the +05:30 timezone offset.

Both reporting boundaries now represent the
intended IST calendar day, independently of
the server's local timezone.

The existing database schema, digest query,
email generation and API response were preserved.

### Regression Tests

File: test/digest.test.js

Added tests covering:
- UTC and Asia/Kolkata runtime timezones.
- Beginning and end of the previous IST day.
- Late-night lead inclusion.
- Exclusion of leads outside the reporting window.
- Correct digest email subject and lead count.

### Verification

Before fix:
- UTC regression test failed.
- Expected 4 leads; received 3.
- Asia/Kolkata regression test passed.

After fix:
- Both digest regression tests passed.
- All four existing tests passed.
- Total: 6 passed, 0 failed.

### Files Changed

- server/lib/digest.js
- test/digest.test.js
- INCIDENTS.md

## Incident 02: Leads Today Counter Resets to Zero

### Reported Issue

The Leads Today counter intermittently displayed
zero in production despite leads being present
in the database.

### Investigation

Reviewed the production deployment configuration
in README.md and traced the /api/stats endpoint
and lead creation logic in server/app.js.

The production environment runs multiple AWS
Lambda instances that share a hosted SQLite
database but maintain independent application
memory.

Reproduced the issue by starting two API
instances connected to the same database,
creating a lead through the first instance,
and requesting dashboard statistics from both.

Also tested existing database records and
midnight boundaries using a controlled clock.

### Root Cause

The dashboard counter was stored in an
in-memory variable initialized to zero within
createApp().

Each API instance maintained a separate counter,
causing inconsistent results when requests
were routed between instances or when a new
instance was initialized.

Additionally, the date rollover logic executed
only when a new enquiry was submitted, rather
than when the current dashboard count was
requested.

### Fix Implemented

Removed the in-memory counter and its associated
increment and reset logic.

Updated GET /api/stats to calculate today's lead
count directly from the shared SQLite database
using a parameterized COUNT query.

The reporting window uses the current IST
calendar day with an inclusive start and an
exclusive end.

The existing API response format was preserved,
so no frontend changes were necessary.

### Regression Tests

File: test/stats.test.js

Added regression tests covering:

- Consistent lead counts across multiple API
  instances sharing the same database.
- Existing persisted leads after a new instance
  is initialized.
- IST midnight boundaries on a UTC runtime.
- Automatic date rollover without a new enquiry.
- Correct zero count for days without leads.

Updated test/helpers.js to support an optional
database path while preserving its existing
in-memory database behavior.

### Verification

Before fix:
- Cross-instance test failed:
  expected 1, received 0.
- Date-boundary test failed:
  expected 3, received 0.

After fix:
- Both new regression tests passed.
- All four original tests passed.
- The counter correctly returned 3, 1 and 0
  across consecutive IST calendar days.

### Files Changed

- server/app.js
- test/helpers.js
- test/stats.test.js
- INCIDENTS.md


## Incident 03: Slow Lead Listing

### Reported Issue

The leads list took several seconds to load
after the database accumulated a few hundred
lead records.

### Investigation

Reviewed the production database configuration
in README.md and traced the GET /api/leads
endpoint in server/app.js.

Identified that the endpoint retrieved the lead
records and then executed additional database
queries inside a loop to obtain owner names
and note counts.

Created a dataset containing 400 assigned leads
with varying note counts and measured the number
of SQL statements prepared during the listing
request.

The original implementation prepared 802 SQL
statements for a single API request.

### Root Cause

The endpoint contained an N+1 query pattern.

After retrieving the lead list, it executed
separate queries for the owner and note count
of each individual lead.

This caused the number of database requests to
increase linearly with the number of leads.

The hosted production database introduced
additional network latency for each query,
amplifying the performance problem.

### Fix Implemented

Replaced the per-lead database queries with
a single SQL listing query using LEFT JOIN,
GROUP BY, COUNT and COALESCE.

The optimized query retrieves lead details,
owner names and aggregated note counts together.

LEFT JOIN preserves unassigned leads, and
COALESCE returns zero for leads without notes.

Preserved the existing authorization scope,
response structure and descending creation-date
ordering.

No frontend changes or database migrations
were required.

### Regression Tests

File: test/lead-list.test.js

Added tests covering:

- SQL statement count when listing 400 leads.
- Complete lead-list response.
- Correct owner names and note counts.
- Preservation of descending date ordering.
- Unassigned leads and zero note counts.
- Existing member-level access restrictions.

SQL statement count was used instead of elapsed
time to provide deterministic regression testing.

### Verification

Before fix:
- Performance regression test failed.
- Expected at most 2 SQL statements.
- Actual SQL statements: 802.
- Functionality preservation test passed.

After fix:
- Both regression tests passed.
- The listing request required only two SQL
  statements, including user identification.
- All four original tests passed.
- Database statement count reduced by 99.75%.

Actual production response time was not measured.

### Files Changed

- server/app.js
- test/lead-list.test.js
- INCIDENTS.md


## Incident 04: Unauthorized Cross-Team Lead Access

### Reported Issue

A sales manager was able to view leads
belonging to the Accounts team.

### Investigation

Reviewed the intended authorization rules
in server/lib/access.js and traced the lead
listing, lead detail and note creation
endpoints in server/app.js.

Created test users representing administrators,
Sales and Accounts managers, and Sales and
Accounts members.

Created assigned and unassigned leads across
both teams and tested each user's permitted
and prohibited operations.

The Sales manager received all six leads
instead of only the three Sales leads.

Direct API requests also allowed the manager
to retrieve another team's lead details and
create notes on unauthorized leads.

### Root Cause

The leadScope() function treated administrators
and managers identically, returning an
unrestricted SQL condition for both roles.

Additionally, the lead detail and note creation
endpoints retrieved leads using only their IDs,
without applying the requesting user's
authorization scope.

This resulted in inconsistent authorization
enforcement across the API.

### Fix Implemented

Updated leadScope() to enforce separate access
rules for administrators, managers and members.

Managers are restricted to leads belonging to
their own team.

Members retain access to unassigned leads and
leads assigned to themselves within their team.

Unknown roles are denied access by default.

Applied the same authorization scope to lead
detail retrieval and note creation using
parameterized SQL queries.

Inaccessible and nonexistent leads return
the same HTTP 404 response.

Preserved the optimized lead listing query
implemented in Incident 03.

### Regression Tests

File: test/access.test.js

Added tests covering:

- Administrator access across all teams.
- Manager access restricted to their own team.
- Member-level team and ownership restrictions.
- Direct lead-detail authorization.
- Authorized and unauthorized note creation.
- Verification that unauthorized requests
  do not create database records.
- Anonymous requests and nonexistent leads.

### Verification

Before fix:
- All three new regression tests failed.
- Sales manager received six leads instead
  of three.
- Unauthorized lead retrieval returned 200.
- Unauthorized note creation returned 201.

After fix:
- All three authorization tests passed.
- All four original tests passed.
- Unauthorized lead access returned 404.
- Unauthorized note requests created no records.

### Scope and Limitations

The existing demonstration identity mechanism
based on the x-user-id header was preserved.

This fix enforces lead-level authorization
within that identity model. Production-grade
authentication and protection of internal
scheduler endpoints are separate concerns.

### Files Changed

- server/lib/access.js
- server/app.js
- test/access.test.js
- INCIDENTS.md

## Incident 05: Missing Lead Notes After Database Migration

### Reported Issue

Existing lead notes appeared empty after the
latest database migration.

### Investigation

Reviewed the database schema, migration
history, seed script and lead-detail API.

Identified that migration 003 introduced a
new content column while retaining the
original body column.

Reproduced the migration against a database
containing existing notes and inspected
both columns after migration.

The original note text remained available
in body, but content was NULL.

Also executed the existing seed script
against a fresh database and identified
399 notes with missing content.

### Root Cause

Migration 003 used an incorrect backfill
condition:

UPDATE notes SET content = body
WHERE content IS NOT NULL;

Newly added nullable columns initially
contained NULL for existing records.

Consequently, the condition excluded the
records that required content restoration.

Additionally, the seed script continued
inserting note text into body without
populating content.

The lead-detail API reads content as the
displayed note text, causing affected notes
to appear empty.

### Fix Implemented

Created migration 004_backfill_notes_content.sql
to copy legacy body values into content
only where content is NULL.

Existing populated content and intentionally
empty values were preserved.

The previously applied migrations were not
modified, as the migration runner records
completed migrations and does not rerun them.

Updated server/seed.js to populate both body
and content when creating sample notes.

No frontend changes or API response changes
were required.

### Regression Tests

File: test/notes-migration.test.js

Added tests covering:

- Migration of notes created under the
  original database schema.
- Recovery of missing note content.
- Preservation of existing formatted content.
- Preservation of intentionally empty content.
- Preservation of original body values.
- Migration execution tracking.
- Retrieval of restored notes through the API.
- Correct note content in freshly seeded databases.

### Verification

Before fix:
- Migration restoration test failed because
  legacy note content remained NULL.
- Seed validation failed with 399 notes
  containing missing content.

After fix:
- Both new regression tests passed.
- All four original tests passed.
- Legacy note content was restored.
- Existing valid note content remained unchanged.
- Fresh seed data contained no missing or
  mismatched note content.

### Files Changed

- server/migrations/004_backfill_notes_content.sql
- server/seed.js
- test/notes-migration.test.js
- INCIDENTS.md

## Incident 06: Duplicate Leads and Thank-You Messages

### Reported Issue

Repeated enquiry form submissions occasionally
created duplicate lead records and sent
multiple thank-you messages to the same customer.

### Investigation

Reviewed the production notes in README.md,
the enquiry form component, lead creation
endpoint and database schema.

Identified that the frontend already generated
a submission_id and retained it until a
successful submission.

However, the backend stored the identifier
without checking whether it had already
been processed.

Reproduced the issue using concurrent requests
with the same submission ID against two API
instances sharing a SQLite database.

The original implementation created two
lead records and two thank-you messages.

Also reproduced the creation of additional
duplicate records when an existing historical
submission ID was replayed.

### Root Cause

The lead creation endpoint was not idempotent.

The database did not enforce submission ID
uniqueness through a persistent registry.

Each request independently sent an email
before inserting its lead record.

Additionally, the frontend did not prevent
repeated form submissions while an existing
request was in progress.

### Fix Implemented

Created migration 005_lead_submissions.sql
to introduce a persistent submission registry
with a unique primary key for submission IDs.

Existing submission identifiers were registered
using their earliest associated lead ID.

Historical duplicate records were preserved
to avoid deleting associated notes or other
valuable data.

Updated the lead creation endpoint to perform
submission lookup, lead insertion and submission
registration inside a SQLite write transaction.

Repeated submission IDs return the original
lead ID with HTTP 200 without creating another
lead or sending another thank-you message.

New submissions return HTTP 201.

The thank-you email is triggered only by the
request that successfully creates a new lead.

Configured a SQLite busy timeout to tolerate
brief database write-lock contention.

Updated the enquiry form to prevent repeated
submissions using a synchronous in-flight
reference and disabled button state.

### Regression Tests

File: test/submissions.test.js

Added tests covering:

- Concurrent requests with identical
  submission IDs across API instances.
- Sequential retries of completed submissions.
- Prevention of duplicate lead records.
- Prevention of duplicate thank-you messages.
- Independent enquiries with different IDs.
- Backward compatibility for requests without
  submission IDs.
- Migration of existing duplicate submission IDs.
- Preservation of historical leads and notes.

### Verification

Before fix:
- Concurrent submission test failed because
  two leads were created instead of one.
- Historical duplicate migration test failed
  because a replay created a third lead.
- Independent submission test passed.

After fix:
- All three new regression tests passed.
- All four original tests passed.
- Concurrent and sequential retries produced
  one lead and one thank-you message.
- Historical duplicate records and notes
  were preserved.
- Frontend production build succeeded.

### Scope and Limitations

Duplicate prevention applies to requests using
the same submission ID.

Legacy requests without an identifier remain
supported but cannot be reliably deduplicated.

Historical duplicate records are retained
for controlled review rather than automatically
deleted or merged.

The implementation prevents repeated email
attempts for an already registered submission.

Guaranteed email delivery following a process
crash or mail-provider failure would require
a durable delivery queue or transactional
outbox with appropriate retry handling.

### Files Changed

- server/migrations/005_lead_submissions.sql
- server/app.js
- server/db.js
- web/src/EnquiryForm.jsx
- test/submissions.test.js
- INCIDENTS.md