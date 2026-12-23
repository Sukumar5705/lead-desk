import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, addUser } from './helpers.js';

async function setup(t) {
    const server = await startTestServer();

    t.after(async () => {
        await server.close();
        server.db.close();
    });

    // Create users representing every supported role.
    addUser(server.db, {
        id: 1,
        role: 'admin',
        team: 'sales',
    });

    addUser(server.db, {
        id: 2,
        role: 'manager',
        team: 'sales',
    });

    addUser(server.db, {
        id: 3,
        role: 'manager',
        team: 'accounts',
    });

    addUser(server.db, {
        id: 4,
        role: 'member',
        team: 'sales',
    });

    addUser(server.db, {
        id: 5,
        role: 'member',
        team: 'accounts',
    });

    const insert = server.db.prepare(
        `INSERT INTO leads
     (name, email, message, team, owner_id)
     VALUES (?, ?, ?, ?, ?)`
    );

    const addLead = (name, team, owner) =>
        Number(
            insert.run(
                name,
                'lead@test.example',
                'Hello',
                team,
                owner
            ).lastInsertRowid
        );

    // Sales team leads.
    const sales = [
        addLead('Sales manager lead', 'sales', 2),
        addLead('Sales member lead', 'sales', 4),
        addLead('Sales unassigned', 'sales', null),
    ];

    // Accounts team leads.
    const accounts = [
        addLead('Accounts manager lead', 'accounts', 3),
        addLead('Accounts member lead', 'accounts', 5),
        addLead('Accounts unassigned', 'accounts', null),
    ];

    const all = [...sales, ...accounts];

    const cases = [
        { userId: 1, allowed: all },
        { userId: 2, allowed: sales },
        { userId: 3, allowed: accounts },
        { userId: 4, allowed: [sales[1], sales[2]] },
        { userId: 5, allowed: [accounts[1], accounts[2]] },
    ];

    return { server, all, cases };
}

// Test 1: Lead listing authorization.
test(
    'lead listing enforces role, team and ownership rules',
    async (t) => {
        const { server, cases } = await setup(t);

        for (const { userId, allowed } of cases) {
            const res = await server.request('/api/leads', {
                userId,
            });

            assert.equal(res.status, 200);

            assert.deepEqual(
                res.body.map((lead) => lead.id).sort((a, b) => a - b),
                [...allowed].sort((a, b) => a - b),
                `Incorrect lead scope for user ${userId}`
            );
        }
    }
);

// Test 2: Direct lead detail authorization.
test(
    'lead detail enforces the same authorization rules',
    async (t) => {
        const { server, all, cases } = await setup(t);

        for (const { userId, allowed } of cases) {
            for (const id of all) {
                const res = await server.request(
                    `/api/leads/${id}`,
                    { userId }
                );

                const permitted = allowed.includes(id);

                assert.equal(
                    res.status,
                    permitted ? 200 : 404,
                    `User ${userId}, lead ${id}`
                );

                if (permitted) {
                    assert.equal(res.body.id, id);
                }
            }
        }

        // Nonexistent lead.
        const missing = await server.request(
            '/api/leads/999999',
            { userId: 1 }
        );

        assert.equal(missing.status, 404);

        // Request without a user identity.
        const anonymous = await server.request(
            `/api/leads/${all[0]}`
        );

        assert.equal(anonymous.status, 401);
    }
);

// Test 3: Note creation authorization.
test(
    'note creation enforces lead access and leaves forbidden leads unchanged',
    async (t) => {
        const { server, all, cases } = await setup(t);

        for (const { userId, allowed } of cases) {
            for (const id of all) {
                const res = await server.request(
                    `/api/leads/${id}/notes`,
                    {
                        method: 'POST',
                        userId,
                        body: { text: 'Follow-up' },
                    }
                );

                const permitted = allowed.includes(id);

                assert.equal(
                    res.status,
                    permitted ? 201 : 404,
                    `User ${userId}, lead ${id}`
                );

                // Verify the database was modified only for authorized users.
                const { count } = server.db.prepare(
                    `SELECT COUNT(*) AS count
           FROM notes
           WHERE lead_id = ? AND author_id = ?`
                ).get(id, userId);

                assert.equal(count, permitted ? 1 : 0);
            }
        }

        // Nonexistent lead.
        const missing = await server.request(
            '/api/leads/999999/notes',
            {
                method: 'POST',
                userId: 1,
                body: { text: 'Follow-up' },
            }
        );

        assert.equal(missing.status, 404);

        // Request without a user identity.
        const anonymous = await server.request(
            `/api/leads/${all[0]}/notes`,
            {
                method: 'POST',
                body: { text: 'Follow-up' },
            }
        );

        assert.equal(anonymous.status, 401);
    }
);