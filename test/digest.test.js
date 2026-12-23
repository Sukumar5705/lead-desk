import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers.js';

const fixtures = [
    ['Before yesterday', '2026-12-21T18:29:59.999Z'],
    ['Start of yesterday', '2026-12-21T18:30:00.000Z'],
    ['Morning lead', '2026-12-22T05:00:00.000Z'],
    ['Late-night lead', '2026-12-22T18:15:00.000Z'],
    ['End of yesterday', '2026-12-22T18:29:59.999Z'],
    ['Start of today', '2026-12-22T18:30:00.000Z'],
];

for (const timezone of ['UTC', 'Asia/Kolkata']) {
    test(
        `digest includes the complete previous IST day in ${timezone}`,
        async (t) => {
            const originalTZ = process.env.TZ;
            process.env.TZ = timezone;

            t.after(() => {
                if (originalTZ === undefined) {
                    delete process.env.TZ;
                } else {
                    process.env.TZ = originalTZ;
                }
            });

            const server = await startTestServer({
                clock: () => new Date('2026-12-23T09:00:00+05:30'),
            });

            t.after(async () => {
                await server.close();
                server.db.close();
            });

            const insertLead = server.db.prepare(
                'INSERT INTO leads (name, email, message, created_at) VALUES (?, ?, ?, ?)'
            );

            const ids = fixtures.map(([name, timestamp]) =>
                Number(
                    insertLead.run(
                        name,
                        'lead@test.example',
                        'Test enquiry',
                        timestamp
                    ).lastInsertRowid
                )
            );

            const res = await server.request('/api/internal/digest', {
                method: 'POST',
            });

            assert.equal(res.status, 200);
            assert.equal(res.body.date, '2026-12-22');
            assert.equal(res.body.count, 4);

            assert.deepEqual(
                res.body.leads.map((lead) => lead.id),
                ids.slice(1, 5)
            );

            const email = server.db
                .prepare('SELECT subject, body FROM outbox')
                .get();

            assert.equal(
                email.subject,
                'Lead summary for 2026-12-22'
            );

            assert.match(email.body, /4 new leads/);
        }
    );
}