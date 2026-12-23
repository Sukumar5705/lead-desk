import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    mkdtempSync,
    copyFileSync,
    rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { openDb, migrate } from '../server/db.js';
import { startTestServer } from './helpers.js';

const migrationsDir = fileURLToPath(
    new URL('../server/migrations/', import.meta.url)
);

test(
    'repair migration restores legacy notes and preserves existing content',
    async (t) => {
        const dir = mkdtempSync(
            join(tmpdir(), 'lead-desk-notes-')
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

        // Simulate the original database before migration 003.
        for (const file of [
            '001_init.sql',
            '002_notes.sql',
        ]) {
            copyFileSync(
                join(migrationsDir, file),
                join(dir, file)
            );
        }

        migrate(db, dir);

        // Create an administrator.
        db.prepare(
            `INSERT INTO users
       (id, name, email, role, team)
       VALUES (?, ?, ?, ?, ?)`
        ).run(
            1,
            'Test Admin',
            'admin@test.example',
            'admin',
            'sales'
        );

        // Create a lead.
        db.prepare(
            `INSERT INTO leads
       (id, name, email, message)
       VALUES (?, ?, ?, ?)`
        ).run(
            1,
            'Test Lead',
            'lead@test.example',
            'Hello'
        );

        // Create a note using the legacy schema.
        db.prepare(
            `INSERT INTO notes
       (lead_id, author_id, body)
       VALUES (?, ?, ?)`
        ).run(
            1,
            1,
            'Legacy follow-up'
        );

        // Apply the original faulty migration.
        copyFileSync(
            join(migrationsDir, '003_notes_content.sql'),
            join(dir, '003_notes_content.sql')
        );

        migrate(db, dir);

        // Confirm the original migration caused missing content.
        assert.equal(
            db.prepare(
                'SELECT content FROM notes WHERE id = 1'
            ).get().content,
            null
        );

        // Simulate additional notes created after migration 003.
        const insert = db.prepare(
            `INSERT INTO notes
       (lead_id, author_id, body, content)
       VALUES (?, ?, ?, ?)`
        );

        insert.run(
            1,
            1,
            'Body-only follow-up',
            null
        );

        insert.run(
            1,
            1,
            'Original plain text',
            'Formatted note'
        );

        insert.run(
            1,
            1,
            'Original body',
            ''
        );

        // Apply pending migrations, including repair migration 004.
        const ran = migrate(db);

        const rows = db.prepare(
            'SELECT body, content FROM notes ORDER BY id'
        ).all();

        // Verify missing values are restored, without overwriting
        // existing content.
        assert.deepEqual(
            rows.map((row) => row.content),
            [
                'Legacy follow-up',
                'Body-only follow-up',
                'Formatted note',
                '',
            ]
        );

        // Verify the original body values are unchanged.
        assert.deepEqual(
            rows.map((row) => row.body),
            [
                'Legacy follow-up',
                'Body-only follow-up',
                'Original plain text',
                'Original body',
            ]
        );

        // Verify the repair migration was recorded.
        assert.ok(
            ran.includes('004_backfill_notes_content.sql')
        );

        // Verify applied migrations are not executed again.
        assert.deepEqual(migrate(db), []);

        db.close();
        db = null;

        // Verify restored content through the actual API.
        server = await startTestServer({ dbPath });

        const res = await server.request(
            '/api/leads/1',
            { userId: 1 }
        );

        assert.equal(res.status, 200);

        const notes = [...res.body.notes].sort(
            (a, b) => a.id - b.id
        );

        assert.deepEqual(
            notes.map((note) => note.text),
            [
                'Legacy follow-up',
                'Body-only follow-up',
                'Formatted note',
                '',
            ]
        );
    }
);

test(
    'seeded notes populate both body and content',
    (t) => {
        const dir = mkdtempSync(
            join(tmpdir(), 'lead-desk-seed-')
        );

        const dbPath = join(dir, 'leads.db');

        let db;

        t.after(() => {
            if (db) {
                db.close();
            }

            rmSync(dir, {
                recursive: true,
                force: true,
            });
        });

        const seedFile = fileURLToPath(
            new URL('../server/seed.js', import.meta.url)
        );

        // Execute the actual seed script using a temporary database.
        const result = spawnSync(
            process.execPath,
            [seedFile],
            {
                env: {
                    ...process.env,
                    DB_PATH: dbPath,
                },
                encoding: 'utf8',
            }
        );

        assert.equal(
            result.status,
            0,
            result.stderr
        );

        db = openDb(dbPath);

        const { total } = db.prepare(
            'SELECT COUNT(*) AS total FROM notes'
        ).get();

        const { missing } = db.prepare(
            `SELECT COUNT(*) AS missing
       FROM notes
       WHERE content IS NULL
       OR content <> body`
        ).get();

        assert.ok(total > 0);
        assert.equal(missing, 0);
    }
);