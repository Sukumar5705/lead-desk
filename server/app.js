import express from 'express';
import { createMailer } from './lib/mailer.js';
import { leadScope } from './lib/access.js';
import { runDigest } from './lib/digest.js';

const TEAMS = ['sales', 'accounts'];

export function createApp({ db, mailer = createMailer(db), clock = () => new Date() } = {}) {
  const app = express();
  app.use(express.json());

  // Counter for the dashboard. Reset when the day changes.


  function currentUser(req) {
    const id = Number(req.get('x-user-id'));
    if (!id) return null;
    return db.prepare('SELECT * FROM users WHERE id = ?').get(id) ?? null;
  }

  function requireUser(req, res, next) {
    const user = currentUser(req);
    if (!user) return res.status(401).json({ error: 'Not signed in' });
    req.user = user;
    next();
  }

  app.get('/api/health', (req, res) => res.json({ ok: true }));

  app.get('/api/users', (req, res) => {
    res.json(db.prepare('SELECT id, name, role, team FROM users ORDER BY id').all());
  });

  // Public enquiry form.
  // Public enquiry form.
  app.post('/api/leads', async (req, res) => {
    const {
      name,
      email,
      phone,
      message,
      team,
      submission_id,
    } = req.body ?? {};

    if (
      typeof name !== 'string' ||
      !name.trim() ||
      typeof email !== 'string' ||
      !email.includes('@') ||
      typeof message !== 'string' ||
      !message.trim()
    ) {
      return res.status(400).json({
        error: 'Name, a valid email and a message are required',
      });
    }

    // Preserve compatibility with clients that omit the ID.
    if (
      submission_id != null &&
      (
        typeof submission_id !== 'string' ||
        !submission_id.trim()
      )
    ) {
      return res.status(400).json({
        error: 'Invalid submission ID',
      });
    }

    const leadTeam = TEAMS.includes(team)
      ? team
      : 'sales';

    const key = submission_id ?? null;

    let id;
    let created = false;

    // Serialize the submission lookup and insert
    // using a SQLite write transaction.
    db.exec('BEGIN IMMEDIATE');

    try {
      const existing = key === null
        ? null
        : db.prepare(
          `SELECT lead_id
           FROM lead_submissions
           WHERE submission_id = ?`
        ).get(key);

      if (existing) {
        // The submission has already been processed.
        id = Number(existing.lead_id);
      } else {
        // Persist the new lead.
        const result = db.prepare(
          `INSERT INTO leads
         (name, email, phone, message, team, submission_id)
         VALUES (?, ?, ?, ?, ?, ?)`
        ).run(
          name.trim(),
          email.trim(),
          phone ?? null,
          message.trim(),
          leadTeam,
          key
        );

        id = Number(result.lastInsertRowid);

        // Register the submission in the same transaction.
        if (key !== null) {
          db.prepare(
            `INSERT INTO lead_submissions
           (submission_id, lead_id)
           VALUES (?, ?)`
          ).run(key, id);
        }

        created = true;
      }

      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }

    // Repeated submissions return the original lead.
    if (!created) {
      return res.status(200).json({ id });
    }

    // Only the request that created the lead
    // sends the thank-you message.
    await mailer.send({
      to: email,
      subject: 'Thanks for your enquiry',
      body: `Hi ${name.trim()}, thanks for getting in touch. Our ${leadTeam} team will reply shortly.`,
    });

    res.status(201).json({ id });
  });

  app.get('/api/stats', (req, res) => {
    const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
    const now = clock();

    const ymd = new Date(now.getTime() + IST_OFFSET_MS)
      .toISOString()
      .slice(0, 10);

    const start = new Date(`${ymd}T00:00:00+05:30`);
    const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);

    const { leadsToday } = db.prepare(
      'SELECT COUNT(*) AS leadsToday FROM leads WHERE created_at >= ? AND created_at < ?'
    ).get(start.toISOString(), end.toISOString());

    res.json({ leadsToday });
  });
  app.get('/api/leads', requireUser, (req, res) => {
    const scope = leadScope(req.user);

    const leads = db.prepare(
      `SELECT leads.*,
            owner.name AS owner_name,
            COALESCE(note_counts.notes_count, 0) AS notes_count
     FROM leads
     LEFT JOIN users AS owner
       ON owner.id = leads.owner_id
     LEFT JOIN (
       SELECT lead_id, COUNT(*) AS notes_count
       FROM notes
       GROUP BY lead_id
     ) AS note_counts
       ON note_counts.lead_id = leads.id
     WHERE ${scope.where}
     ORDER BY leads.created_at DESC`
    ).all(...scope.params);

    res.json(leads);
  });

  app.get('/api/leads/:id', requireUser, (req, res) => {
    const scope = leadScope(req.user);

    const lead = db.prepare(
      `SELECT leads.*
     FROM leads
     WHERE leads.id = ? AND (${scope.where})`
    ).get(Number(req.params.id), ...scope.params);

    if (!lead) {
      return res.status(404).json({
        error: 'Lead not found',
      });
    }

    const notes = db.prepare(
      `SELECT notes.id,
            notes.content AS text,
            notes.created_at,
            users.name AS author
     FROM notes
     JOIN users ON users.id = notes.author_id
     WHERE notes.lead_id = ?
     ORDER BY notes.created_at`
    ).all(lead.id);

    res.json({ ...lead, notes });
  });

  app.post('/api/leads/:id/notes', requireUser, (req, res) => {
    const text = req.body?.text?.trim();

    if (!text) {
      return res.status(400).json({
        error: 'Note text is required',
      });
    }

    // Apply the requesting user's authorization scope.
    const scope = leadScope(req.user);

    const lead = db.prepare(
      `SELECT leads.id
     FROM leads
     WHERE leads.id = ? AND (${scope.where})`
    ).get(Number(req.params.id), ...scope.params);

    // Prevent access to unauthorized or nonexistent leads.
    if (!lead) {
      return res.status(404).json({
        error: 'Lead not found',
      });
    }

    const result = db.prepare(
      `INSERT INTO notes
     (lead_id, author_id, body, content)
     VALUES (?, ?, ?, ?)`
    ).run(lead.id, req.user.id, text, text);

    res.status(201).json({
      id: Number(result.lastInsertRowid),
    });
  });

  // Called by the scheduler every morning at 9:00 AM IST.
  app.post('/api/internal/digest', async (req, res) => {
    res.json(await runDigest(db, mailer, clock()));
  });

  return app;
}
