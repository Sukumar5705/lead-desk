import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    mkdtempSync,
    copyFileSync,
    readdirSync,
    rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, migrate } from '../server/db.js';
import {
    startTestServer,
    addUser,
} from './helpers.js';

const enquiry = {
    name: 'Test Customer',
    email: 'customer@test.example',
    message: 'Hello',
    team: 'sales',
};

function submit(server, body) {
    return server.request('/api/leads', {
        method: 'POST',
        body,
    });
}

function countLeads(db) {
    return db.prepare(
        'SELECT COUNT(*) AS count FROM leads'
    ).get().count;
}

function countThankYous(db) {
    return db.prepare(
        'SELECT COUNT(*) AS count FROM outbox WHERE subject = ?'
    ).get('Thanks for your enquiry').count;
}

// Test 1: Concurrent requests and subsequent retries.
test(
    'concurrent and repeated submissions across instances create one lead and one email',
    async (t) => {
        const dir = mkdtempSync(
            join(tmpdir(), 'lead-desk-submissions-')
        );

        const dbPath = join(dir, 'leads.db');

        let first;
        let second;

        t.after(async () => {
            for (const server of [second, first]) {
                if (server) {
                    await server.close();
                    server.db.close();
                }
            }

            rmSync(dir, {
                recursive: true,
                force: true,
            });
        });

        first = await startTestServer({ dbPath });
        second = await startTestServer({ dbPath });

        const body = {
            ...enquiry,
            submission_id: 'same-submission',
        };

        // Submit simultaneously through separate API instances.
        const results = await Promise.all([
            submit(first, body),
            submit(second, body),
        ]);

        assert.equal(countLeads(first.db), 1);
        assert.equal(countThankYous(first.db), 1);

        assert.deepEqual(
            results.map((res) => res.status).sort(),
            [200, 201]
        );

        assert.equal(
            results[0].body.id,
            results[1].body.id
        );

        // Repeat the request after the first submission completes.
        const replay = await submit(second, body);

        assert.equal(replay.status, 200);
        assert.equal(
            replay.body.id,
            results[0].body.id
        );

        assert.equal(countLeads(first.db), 1);
        assert.equal(countThankYous(first.db), 1);
    }
);

// Test 2: Preserve legitimate independent enquiries.
test(
    'different submission IDs and requests without IDs remain independent',
    async (t) => {
        const server = await startTestServer();

        t.after(async () => {
            await server.close();
            server.db.close();
        });

        const results = await Promise.all([
            submit(server, {
                ...enquiry,
                submission_id: 'new-submission-a',
            }),

            submit(server, {
                ...enquiry,
                submission_id: 'new-submission-b',
            }),

            submit(server, enquiry),

            submit(server, enquiry),
        ]);

        assert.ok(
            results.every((res) => res.status === 201)
        );

        assert.equal(
            new Set(results.map((res) => res.body.id)).size,
            4
        );

        assert.equal(countLeads(server.db), 4);
        assert.equal(countThankYous(server.db), 4);
    }
);

// Test 3: Safely migrate databases with historical duplicates.
test(
    'migration retains historical duplicates and prevents new replays of their keys',
    async (t) => {
        const dir = mkdtempSync(
            join(tmpdir(), 'lead-desk-legacy-submissions-')
        );

        const dbPath = join(dir, 'leads.db');

        let db = openDb(dbPath);
        let server;

        t.after(async () => {
            if (server) {
                await server.close();
                server.db.close();
            }

            if (db) {
                db.close();
            }

            rmSync(dir, {
                recursive: true,
                force: true,
            });
        });

        const migrationsDir = fileURLToPath(
            new URL('../server/migrations/', import.meta.url)
        );

        // Simulate a database before migration 005.
        const oldMigrations = readdirSync(migrationsDir)
            .filter((file) =>
                file.endsWith('.sql') && file < '005_'
            );

        for (const file of oldMigrations) {
            copyFileSync(
                join(migrationsDir, file),
                join(dir, file)
            );
        }

        migrate(db, dir);

        addUser(db, {
            id: 1,
            role: 'admin',
            team: 'sales',
        });

        const insert = db.prepare(
            `INSERT INTO leads
       (name, email, message, team, submission_id)
       VALUES (?, ?, ?, ?, ?)`
        );

        // Simulate historical duplicate leads.
        const first = Number(
            insert.run(
                enquiry.name,
                enquiry.email,
                enquiry.message,
                enquiry.team,
                'legacy-key'
            ).lastInsertRowid
        );

        const second = Number(
            insert.run(
                enquiry.name,
                enquiry.email,
                enquiry.message,
                enquiry.team,
                'legacy-key'
            ).lastInsertRowid
        );

        // Attach a note to the historical duplicate.
        db.prepare(
            `INSERT INTO notes
       (lead_id, author_id, body, content)
       VALUES (?, ?, ?, ?)`
        ).run(
            second,
            1,
            'Existing note',
            'Existing note'
        );

        const ran = migrate(db);

        db.close();
        db = null;

        server = await startTestServer({ dbPath });

        const replay = await submit(server, {
            ...enquiry,
            submission_id: 'legacy-key',
        });

        // Preserve historical records without creating another.
        assert.equal(countLeads(server.db), 2);
        assert.equal(countThankYous(server.db), 0);

        assert.equal(replay.status, 200);
        assert.equal(replay.body.id, first);

        const note = server.db.prepare(
            'SELECT content FROM notes WHERE lead_id = ?'
        ).get(second);

        assert.equal(note.content, 'Existing note');

        assert.ok(
            ran.includes('005_lead_submissions.sql')
        );
    }
);