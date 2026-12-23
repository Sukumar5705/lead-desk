import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startTestServer } from './helpers.js';

test(
    'today count is consistent across API instances sharing a database',
    async (t) => {
        const dir = mkdtempSync(join(tmpdir(), 'lead-desk-stats-'));
        const dbPath = join(dir, 'leads.db');

        let first;
        let second;
        let now = new Date();

        const clock = () => now;

        t.after(async () => {
            for (const server of [second, first]) {
                if (server) {
                    await server.close();
                    server.db.close();
                }
            }

            rmSync(dir, { recursive: true, force: true });
        });

        first = await startTestServer({ clock, dbPath });

        const created = await first.request('/api/leads', {
            method: 'POST',
            body: {
                name: 'Test Lead',
                email: 'lead@test.example',
                message: 'Hello',
            },
        });

        assert.equal(created.status, 201);

        // Use the actual persisted timestamp to avoid a midnight
        // race while running the test.
        const { created_at } = first.db.prepare(
            'SELECT created_at FROM leads WHERE id = ?'
        ).get(created.body.id);

        now = new Date(created_at);

        // Start another instance using the same database.
        second = await startTestServer({ clock, dbPath });

        const a = await first.request('/api/stats');
        const b = await second.request('/api/stats');

        assert.equal(a.status, 200);
        assert.equal(b.status, 200);

        assert.deepEqual(a.body, { leadsToday: 1 });
        assert.deepEqual(b.body, { leadsToday: 1 });
    }
);

test(
    'today count uses IST boundaries and changes without a new submission',
    async (t) => {
        let now = new Date('2026-12-23T23:59:59.999+05:30');

        const originalTZ = process.env.TZ;
        process.env.TZ = 'UTC';

        t.after(() => {
            if (originalTZ === undefined) {
                delete process.env.TZ;
            } else {
                process.env.TZ = originalTZ;
            }
        });

        const server = await startTestServer({
            clock: () => now,
        });

        t.after(async () => {
            await server.close();
            server.db.close();
        });

        const insert = server.db.prepare(
            'INSERT INTO leads (name, email, message, created_at) VALUES (?, ?, ?, ?)'
        );

        const timestamps = [
            '2026-12-22T18:29:59.999Z',
            '2026-12-22T18:30:00.000Z',
            '2026-12-23T05:00:00.000Z',
            '2026-12-23T18:29:59.999Z',
            '2026-12-23T18:30:00.000Z',
        ];

        for (const timestamp of timestamps) {
            insert.run(
                'Test Lead',
                'lead@test.example',
                'Hello',
                timestamp
            );
        }

        const today = await server.request('/api/stats');

        assert.equal(today.status, 200);
        assert.deepEqual(today.body, { leadsToday: 3 });

        // Advance to the next IST calendar day.
        now = new Date('2026-12-24T00:00:00+05:30');

        const tomorrow = await server.request('/api/stats');

        assert.equal(tomorrow.status, 200);
        assert.deepEqual(tomorrow.body, { leadsToday: 1 });

        // Advance to a day with no leads.
        now = new Date('2026-12-25T00:00:00+05:30');

        const emptyDay = await server.request('/api/stats');

        assert.equal(emptyDay.status, 200);
        assert.deepEqual(emptyDay.body, { leadsToday: 0 });
    }
);