import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, addUser } from './helpers.js';

test(
    'listing 400 leads uses a constant number of database queries',
    async (t) => {
        const server = await startTestServer();

        t.after(async () => {
            await server.close();
            server.db.close();
        });

        addUser(server.db, {
            id: 1,
            role: 'admin',
            team: 'sales',
        });

        addUser(server.db, {
            id: 2,
            role: 'member',
            team: 'sales',
        });

        const insertLead = server.db.prepare(
            `INSERT INTO leads
       (name, email, message, team, owner_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
        );

        const insertNote = server.db.prepare(
            `INSERT INTO notes
       (lead_id, author_id, body, content)
       VALUES (?, ?, ?, ?)`
        );

        const expected = [];

        // Create 400 leads with different note counts.
        for (let i = 0; i < 400; i++) {
            const created = new Date(
                Date.UTC(2026, 11, 23) + i * 1000
            ).toISOString();

            const id = Number(
                insertLead.run(
                    `Lead ${i}`,
                    `lead${i}@test.example`,
                    'Test enquiry',
                    'sales',
                    2,
                    created
                ).lastInsertRowid
            );

            for (let n = 0; n < i % 3; n++) {
                insertNote.run(
                    id,
                    2,
                    'Follow-up',
                    'Follow-up'
                );
            }

            expected.push({
                id,
                owner_name: 'User 2',
                notes_count: i % 3,
            });
        }

        // Count SQL statements prepared during the API request.
        let queryCount = 0;

        const originalPrepare = server.db.prepare;

        server.db.prepare = function (...args) {
            queryCount++;
            return originalPrepare.apply(this, args);
        };

        let res;

        try {
            res = await server.request('/api/leads', {
                userId: 1,
            });
        } finally {
            server.db.prepare = originalPrepare;
        }

        assert.equal(res.status, 200);
        assert.equal(res.body.length, 400);

        assert.deepEqual(
            res.body.map(({ id, owner_name, notes_count }) => ({
                id,
                owner_name,
                notes_count,
            })),
            expected.reverse()
        );

        assert.ok(
            queryCount <= 2,
            `Expected at most 2 SQL statements, got ${queryCount}`
        );
    }
);

test(
    'lead listing preserves unassigned leads, zero note counts and member scope',
    async (t) => {
        const server = await startTestServer();

        t.after(async () => {
            await server.close();
            server.db.close();
        });

        addUser(server.db, {
            id: 1,
            role: 'member',
            team: 'sales',
        });

        addUser(server.db, {
            id: 2,
            role: 'manager',
            team: 'sales',
        });

        const insert = server.db.prepare(
            `INSERT INTO leads
       (name, email, message, team, owner_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
        );

        const unassigned = Number(
            insert.run(
                'Unassigned',
                'a@test.example',
                'Hello',
                'sales',
                null,
                '2026-12-23T00:00:00.000Z'
            ).lastInsertRowid
        );

        const assigned = Number(
            insert.run(
                'My lead',
                'b@test.example',
                'Hello',
                'sales',
                1,
                '2026-12-23T01:00:00.000Z'
            ).lastInsertRowid
        );

        insert.run(
            'Other owner',
            'c@test.example',
            'Hello',
            'sales',
            2,
            '2026-12-23T02:00:00.000Z'
        );

        insert.run(
            'Other team',
            'd@test.example',
            'Hello',
            'accounts',
            null,
            '2026-12-23T03:00:00.000Z'
        );

        server.db.prepare(
            `INSERT INTO notes
       (lead_id, author_id, body, content)
       VALUES (?, ?, ?, ?)`
        ).run(
            assigned,
            1,
            'Follow-up',
            'Follow-up'
        );

        const res = await server.request('/api/leads', {
            userId: 1,
        });

        assert.equal(res.status, 200);

        assert.deepEqual(
            res.body.map(({ id, owner_name, notes_count }) => ({
                id,
                owner_name,
                notes_count,
            })),
            [
                {
                    id: assigned,
                    owner_name: 'User 1',
                    notes_count: 1,
                },
                {
                    id: unassigned,
                    owner_name: null,
                    notes_count: 0,
                },
            ]
        );
    }
);