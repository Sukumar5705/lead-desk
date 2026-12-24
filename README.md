# Lead Desk

Lead Desk is a web-based enquiry management application that collects customer enquiries from client websites, organizes them for Sales and Accounts teams, and generates daily lead summary emails.

This repository contains the completed Software Developer Internship assessment for Marketing Mojito, including six incident fixes, automated regression tests, technical documentation, and incremental Git commit history.

## Technology Stack

| Component | Technology |
|---|---|
| Frontend | React, Vite |
| Backend | Node.js, Express.js |
| Database | SQLite (`node:sqlite`) |
| Testing | Node.js native test runner |
| Version Control | Git, GitHub |

## Features

- Customer enquiry submission.
- Dashboard with database-backed daily lead counts.
- Lead listing with assigned owner information and note counts.
- Role-based and team-based lead access.
- Lead details and follow-up notes.
- Daily lead summary generation using IST date boundaries.
- Duplicate submission prevention using persistent submission identifiers.
- Simulated email delivery through a database outbox.

## Assessment Summary

All six reported incidents were investigated and addressed through targeted changes to the existing application.

| Incident | Reported Problem | Resolution |
|---|---|---|
| 01 | Missing leads in daily summary | Explicit IST reporting boundaries |
| 02 | Daily lead counter resets to zero | Persistent database-backed lead count |
| 03 | Slow lead listing | Eliminated N+1 database queries |
| 04 | Unauthorized cross-team lead access | Consistent backend authorization across lead routes |
| 05 | Missing notes after database migration | Forward migration to restore legacy note content |
| 06 | Duplicate leads and thank-you messages | Transactional submission deduplication and frontend submission locking |

Detailed root-cause analysis, implementation decisions, regression tests, and verification results are available in [INCIDENTS.md](INCIDENTS.md).

## Requirements

- Node.js 22.13 or later
- npm
- Git

The application uses the built-in `node:sqlite` module.

No external accounts, API keys, paid services, or separate database server are required for local development.

## Getting Started

### 1. Clone the repository

```bash
git clone <repository-url>
cd lead-desk
```

### 2. Install dependencies

```bash
npm install
```

### 3. Initialize the database

For a fresh installation:

```bash
npm run seed
```

This command applies the database migrations and creates `data/lead-desk.db` with five sample users and 400 sample leads.

For an existing installation, apply pending migrations without deleting the database:

```bash
npm run migrate
```

### 4. Start the backend

Open a terminal and run:

```bash
npm run server
```

The API will be available at:

http://localhost:4000

### 5. Start the frontend

Open a separate terminal and run:

```bash
npm run web
```

The web application will be available at:

http://localhost:5173

## Using the Application

### Dashboard

The dashboard displays the number of leads received during the current IST calendar day.

Lead counts are calculated directly from the database, ensuring consistency across API instances and application restarts.

The dashboard also provides an option to generate the previous day's lead summary manually.

### Lead Management

Users can view enquiries, assigned owners, team information, lead details, and follow-up notes according to their permitted access scope.

### User Access

The application provides a demonstration identity selector through the **Signed in as** menu.

The selected user ID is sent to the backend through the `x-user-id` request header.

| User | Role | Team |
|---|---|---|
| Asha Rao | Admin | Sales |
| Ravi Menon | Manager | Sales |
| Meera Shah | Manager | Accounts |
| Kabir Singh | Member | Sales |
| Neha Iyer | Member | Accounts |

### Authorization Rules

| Role | Permissions |
|---|---|
| Admin | Access to all leads |
| Manager | Access to all leads belonging to their own team |
| Member | Access to unassigned leads and leads assigned to themselves within their own team |

These rules are enforced on the backend for lead listing, lead detail retrieval, and note creation.

The demonstration user selector is not a production authentication system.

### Enquiry Form

The enquiry form allows customers to submit their contact information and enquiry details.

Each form submission generates a unique submission identifier. Repeated requests using the same identifier return the original lead ID without creating another record or initiating another thank-you email.

The Send button is disabled while a submission is being processed.

### Email Simulation

Emails are not actually delivered to external recipients in the local environment.

Daily summaries and thank-you messages are stored in the SQLite `outbox` table.

To inspect recent messages, run:

```bash
node -e "const {DatabaseSync}=require('node:sqlite');console.table(new DatabaseSync('data/lead-desk.db').prepare('SELECT * FROM outbox ORDER BY id DESC LIMIT 10').all())"
```

## API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/health` | API health check |
| GET | `/api/users` | Retrieve demonstration users |
| GET | `/api/stats` | Retrieve today's lead count |
| GET | `/api/leads` | Retrieve authorized leads |
| GET | `/api/leads/:id` | Retrieve authorized lead details |
| POST | `/api/leads` | Submit a customer enquiry |
| POST | `/api/leads/:id/notes` | Create a note on an authorized lead |
| POST | `/api/internal/digest` | Generate the previous day's summary |

Lead-management endpoints requiring a user identity use the `x-user-id` header.

## Database Migrations

Database migrations are maintained in `server/migrations/` and applied in numerical order.

| Migration | Purpose |
|---|---|
| `001_init.sql` | Initialize users, leads, and outbox tables |
| `002_notes.sql` | Create the notes table |
| `003_notes_content.sql` | Introduce the note content column |
| `004_backfill_notes_content.sql` | Restore missing legacy note content |
| `005_lead_submissions.sql` | Introduce a persistent submission registry |

The migration runner records applied migrations in the `schema_migrations` table.

Previously applied migration files are preserved. Existing databases are upgraded through new forward migrations rather than modifying migration history.

Apply pending migrations using:

```bash
npm run migrate
```

Existing lead records and notes are preserved during the upgrade process.

## Testing

The project uses the built-in Node.js test runner.

Run the complete test suite:

```bash
npm test
```

### Test Coverage

| Test File | Tests | Coverage |
|---|---:|---|
| `leads.test.js` | 4 | Existing API functionality |
| `digest.test.js` | 2 | IST reporting boundaries |
| `stats.test.js` | 2 | Counter persistence and midnight rollover |
| `lead-list.test.js` | 2 | Query efficiency and response correctness |
| `access.test.js` | 3 | Role, team, and ownership authorization |
| `notes-migration.test.js` | 2 | Migration recovery and seed integrity |
| `submissions.test.js` | 3 | Concurrent requests and duplicate prevention |
| **Total** | **18** | |

### Final Test Results

```text
Total tests: 18
Passed:      18
Failed:      0
```

Regression tests use isolated in-memory or temporary SQLite databases and do not modify the main application database.

### Production Build

To verify the frontend production build:

```bash
npm run build
```

The compiled frontend is generated in the `dist/` directory.

## Available Scripts

| Command | Description |
|---|---|
| `npm install` | Install dependencies |
| `npm run seed` | Initialize and populate a fresh database |
| `npm run migrate` | Apply pending database migrations |
| `npm run server` | Start the Express API |
| `npm run web` | Start the Vite development server |
| `npm test` | Execute all automated tests |
| `npm run build` | Build the frontend for production |

## Project Structure

```text
lead-desk/
├── data/
│   └── .gitkeep
├── server/
│   ├── app.js
│   ├── db.js
│   ├── index.js
│   ├── migrate.js
│   ├── seed.js
│   ├── lib/
│   │   ├── access.js
│   │   ├── digest.js
│   │   └── mailer.js
│   └── migrations/
│       ├── 001_init.sql
│       ├── 002_notes.sql
│       ├── 003_notes_content.sql
│       ├── 004_backfill_notes_content.sql
│       └── 005_lead_submissions.sql
├── web/
│   ├── index.html
│   └── src/
│       ├── App.jsx
│       ├── Dashboard.jsx
│       ├── EnquiryForm.jsx
│       ├── LeadDetail.jsx
│       ├── LeadList.jsx
│       ├── api.js
│       ├── main.jsx
│       └── styles.css
├── test/
│   ├── helpers.js
│   ├── leads.test.js
│   ├── digest.test.js
│   ├── stats.test.js
│   ├── lead-list.test.js
│   ├── access.test.js
│   ├── notes-migration.test.js
│   └── submissions.test.js
├── INCIDENTS.md
├── TRANSCRIPT.md
├── README.md
├── package.json
├── package-lock.json
└── vite.config.js
```

## Engineering Improvements

### Timezone Consistency

Daily summaries and dashboard counters use explicit IST calendar boundaries rather than relying on the application's runtime timezone.

### Stateless API Behavior

Dashboard statistics are derived from persistent database records rather than process-local counters.

### Database Performance

Lead owner information and note counts are retrieved using SQL joins and aggregation.

For the tested dataset of 400 assigned leads, the listing operation was reduced from 802 SQL statements to two, including user identification.

### Authorization

A shared authorization policy is applied consistently across lead-management endpoints, preventing cross-team access within the application's existing identity model.

### Data Integrity

A forward database migration restores missing note content without overwriting valid existing content or deleting historical records.

### Idempotency

A persistent submission registry and database transactions prevent repeated requests with the same submission identifier from creating additional leads.

## Production Considerations

The original deployment scenario described in the assessment includes:

- AWS Lambda in the Mumbai region (`ap-south-1`).
- Multiple API instances sharing a hosted SQLite database.
- Approximately 10 ms of network round-trip latency per database query.
- A scheduler invoking `POST /api/internal/digest` at 9:00 AM IST.
- Enquiry forms embedded on client websites.
- Migrations 001–003 already applied in production.

The implemented fixes account for these conditions without replacing the existing application architecture.

For an existing deployment, migrations 004 and 005 must be applied before deploying the updated application.

The assessment implementation was verified locally. Actual production deployment and production latency measurements are outside the scope of this submission.

## Known Limitations

- The `x-user-id` identity selector is intended for demonstration purposes and is not secure production authentication.
- Production authentication and protection of internal scheduler endpoints require additional configuration.
- Email delivery is simulated locally through the outbox table.
- Duplicate prevention requires a submission identifier; legacy requests without identifiers remain supported but cannot be reliably deduplicated.
- Historical duplicate records are retained to protect associated notes and other existing data.
- Guaranteed email delivery after process or provider failures would require durable delivery tracking and retry handling.

## Assignment Documentation

- [INCIDENTS.md](INCIDENTS.md) — Incident investigations, root causes, implemented fixes, and regression test results.
- [TRANSCRIPT.md](TRANSCRIPT.md) — AI assistance disclosure and original conversation transcript.

The repository's Git commit history records the incremental development, testing, and documentation changes.

## Submission

**Candidate:** Erugadindla Sukumar  
**Role:** Software Developer Intern  
**Organization:** Marketing Mojito  
**Assessment:** Lead Desk — Round 1  

All six reported incidents have been addressed, with 18 automated tests passing.