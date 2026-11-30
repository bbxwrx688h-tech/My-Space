const { createHash, randomBytes } = require('node:crypto');
const os = require('node:os');
const { performance } = require('node:perf_hooks');
const { testDatabase } = require('../database.cjs');

const userCount = 200;
const pollIntervalMs = 15_000;
const phaseDurationMs = 30_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
const digest = (token) => createHash('sha256').update(token).digest('hex');

function percentile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.ceil(sorted.length * fraction) - 1] * 10) / 10;
}

function summarize(results) {
  const statuses = {};
  for (const result of results) statuses[result.status] = (statuses[result.status] || 0) + 1;
  const times = results.map((result) => result.ms);
  return {
    requests: results.length,
    statuses,
    medianMs: percentile(times, 0.5),
    p95Ms: percentile(times, 0.95),
    maxMs: percentile(times, 1),
  };
}

async function seed(pool) {
  const people = await pool.query(
    `INSERT INTO people(source, upn, name, surname, role, site)
     SELECT 'adfs', 'load-' || n || '@example.test', 'Load', 'User ' || n, 'user', 'MID'
     FROM generate_series(1, $1::int) AS n RETURNING id`,
    [userCount],
  );
  const tokens = people.rows.map(() => randomBytes(32).toString('hex'));
  await pool.query(
    `INSERT INTO sessions(digest, person_id, expires)
     SELECT digest, person_id, now() + interval '12 hours'
     FROM unnest($1::text[], $2::int[]) AS s(digest, person_id)`,
    [tokens.map(digest), people.rows.map((row) => row.id)],
  );
  const stations = await pool.query(
    `INSERT INTO stations(owner_id, site, room, os, description)
     SELECT id, 'MID', 'load-' || id, 'Linux', 'Synthetic workstation'
     FROM people WHERE id=ANY($1::int[]) RETURNING id`,
    [people.rows.slice(0, 50).map((row) => row.id)],
  );
  const offers = await pool.query(
    `INSERT INTO offers(station_id, note)
     SELECT id, 'Synthetic offer' FROM unnest($1::int[]) AS id RETURNING id, station_id`,
    [stations.rows.map((row) => row.id)],
  );
  await pool.query(
    `INSERT INTO offer_days(offer_id, station_id, day)
     SELECT o.id, o.station_id, CURRENT_DATE + n
     FROM offers o CROSS JOIN generate_series(1, 14) AS n
     WHERE o.id=ANY($1::int[])`,
    [offers.rows.map((row) => row.id)],
  );
  await pool.query(
    `INSERT INTO meetings(room_id, organizer_id, title, description, starts, ends)
     SELECT (SELECT id FROM rooms ORDER BY id LIMIT 1), id, 'Synthetic meeting', '',
       now() + interval '1 day' + (id * interval '1 hour'),
       now() + interval '1 day' + (id * interval '1 hour') + interval '30 minutes'
     FROM people WHERE id=ANY($1::int[])`,
    [people.rows.slice(0, 100).map((row) => row.id)],
  );
  await pool.query(
    `INSERT INTO notices(person_id, message)
     SELECT id, 'Synthetic notice' FROM people CROSS JOIN generate_series(1, 10)
     WHERE id=ANY($1::int[])`,
    [people.rows.map((row) => row.id)],
  );
  const { rows } = await pool.query('SELECT (CURRENT_DATE + 1)::text AS day');
  return {
    cookies: tokens.map((token) => `myspace=${token}`),
    offers: offers.rows,
    day: rows[0].day,
  };
}

async function main() {
  const cleanup = await testDatabase();
  const { pool } = require('../../dist/server/db/connection');
  const { buildApp } = require('../../dist/server/main');
  let app;
  try {
    app = await buildApp(true);
    await app.listen(0, '127.0.0.1');
    const port = app.getHttpServer().address().port;
    const base = `http://127.0.0.1:${port}/api/`;
    const fixture = await seed(pool);
    const report = {
      environment: {
        platform: os.platform(),
        arch: os.arch(),
        cpus: os.availableParallelism(),
        memoryGiB: Math.round(os.totalmem() / 1024 ** 3),
        node: process.version,
        appInstances: 1,
        database: 'configured local test database',
        poolMax: pool.options.max,
      },
      fixture: { users: userCount, stations: 50, offeredDays: 700, meetings: 100, notices: 2000 },
      phases: [],
    };
    console.log('Running three 30-second HTTP load phases (30, 100, 200 active users).');
    let unexpected = 0;
    async function request(path, cookie, body) {
      const started = performance.now();
      try {
        const response = await fetch(base + path, {
          method: body ? 'POST' : 'GET',
          headers: {
            cookie,
            'x-my-space': '1',
            ...(body ? { 'content-type': 'application/json' } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
          signal: AbortSignal.timeout(20_000),
        });
        await response.arrayBuffer();
        return { status: String(response.status), ms: performance.now() - started };
      } catch {
        return { status: 'network_error', ms: performance.now() - started };
      }
    }
    for (const [phaseIndex, active] of [30, 100, 200].entries()) {
      const workspace = [];
      const bookings = [];
      const poolPeak = { total: 0, idle: 0, waiting: 0 };
      const sampler = setInterval(() => {
        poolPeak.total = Math.max(poolPeak.total, pool.totalCount);
        poolPeak.idle = Math.max(poolPeak.idle, pool.idleCount);
        poolPeak.waiting = Math.max(poolPeak.waiting, pool.waitingCount);
      }, 25);
      const start = performance.now();
      const users = Array.from({ length: active }, async (_, index) => {
        await sleep((index / active) * pollIntervalMs);
        while (performance.now() - start < phaseDurationMs) {
          const iteration = performance.now();
          workspace.push(await request('workspace', fixture.cookies[index]));
          await sleep(
            Math.min(
              pollIntervalMs - (performance.now() - iteration),
              phaseDurationMs - (performance.now() - start),
            ),
          );
        }
      });
      const book = (async () => {
        await sleep(phaseDurationMs / 2);
        const results = await Promise.all(
          Array.from({ length: 10 }, (_, index) =>
            request('stations/days', fixture.cookies[100 + phaseIndex * 10 + index], {
              action: 'book',
              offerId: fixture.offers[phaseIndex * 10 + index].id,
              days: [fixture.day],
            }),
          ),
        );
        bookings.push(...results);
      })();
      await Promise.all([...users, book]);
      clearInterval(sampler);
      const elapsed = (performance.now() - start) / 1000;
      const phase = {
        activeUsers: active,
        elapsedSeconds: Math.round(elapsed * 10) / 10,
        workspace: summarize(workspace),
        bookings: summarize(bookings),
        peakPool: poolPeak,
      };
      unexpected +=
        workspace.filter((r) => r.status !== '200').length +
        bookings.filter((r) => r.status !== '201').length;
      report.phases.push(phase);
      console.log(JSON.stringify(phase));
    }
    const race = await Promise.all(
      Array.from({ length: 30 }, (_, index) =>
        request('stations/days', fixture.cookies[150 + index], {
          action: 'book',
          offerId: fixture.offers[40].id,
          days: [fixture.day],
        }),
      ),
    );
    report.bookingRace = summarize(race);
    const winners = race.filter((r) => r.status === '201').length;
    const conflicts = race.filter((r) => r.status === '409').length;
    if (winners !== 1 || conflicts !== 29) unexpected++;
    report.unexpectedResults = unexpected;
    console.log(JSON.stringify(report, null, 2));
    if (unexpected) process.exitCode = 1;
  } finally {
    if (app) await app.close();
    await pool.end();
    await cleanup();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
