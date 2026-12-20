import assert from "node:assert/strict";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { createPool } from "../services/database.js";
import { createCommunityStore } from "../services/community.js";
import { createApp } from "../app.js";
import { migrate } from "./migrate.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) {
  console.error("Set TEST_DATABASE_URL to a disposable PostgreSQL database.");
  process.exit(1);
}
if (process.env.DATABASE_URL === databaseUrl) {
  console.error("TEST_DATABASE_URL must differ from DATABASE_URL.");
  process.exit(1);
}

const schema = "echoguard_test_" + randomBytes(10).toString("hex");
const admin = createPool(databaseUrl);
const makePool = () => createPool(databaseUrl, { options: "-c search_path=" + schema });
const abuseSecret = randomBytes(32).toString("hex");
const phone = "+12025550100";
const description = "Synthetic private description";
const payload = { phone, category: "payment", description, consent: true };
const encoded = new URLSearchParams({ phone });
let pool;
let store;
let server;
let baseUrl;
let created = false;

async function openApp() {
  pool = makePool();
  store = createCommunityStore({ pool, abuseSecret });
  server = createApp({ communityStore: store }).listen(0, "127.0.0.1");
  await once(server, "listening");
  baseUrl = "http://127.0.0.1:" + server.address().port;
}

async function closeApp() {
  if (server) await new Promise((resolve) => server.close(resolve));
  server = undefined;
  await pool?.end();
  pool = undefined;
}

function jsonRequest(url, body) {
  return fetch(baseUrl + url, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

try {
  // The identifier is generated internally from a fixed prefix and hex.
  await admin.query(`CREATE SCHEMA "${schema}"`);
  created = true;
  await openApp();
  await migrate(pool);
  await migrate(pool);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM echoguard_migrations")).rows[0].n, 1);
  assert.equal((await jsonRequest("/api/community/reports", { ...payload, consent: false })).status, 400);
  const submissions = await Promise.all([
    jsonRequest("/api/community/reports", payload), jsonRequest("/api/community/reports", payload),
  ]);
  assert.deepEqual(submissions.map(({ status }) => status).sort(), [200, 201]);
  const duplicate = submissions.find(({ status }) => status === 200);
  assert.equal((await duplicate.json()).duplicate, true);
  assert.equal((await jsonRequest("/api/community/review", { phone, reason: "privacy" })).status, 201);

  await closeApp();
  await openApp();
  const visible = await (await fetch(baseUrl + "/api/community/search?" + encoded)).json();
  assert.equal(visible.total, 1);
  assert.equal(visible.categories[0].category, "payment");
  assert.ok(visible.latest);
  assert.doesNotMatch(JSON.stringify(visible), /description|connection_hash|"id"|Synthetic private/);
  const privateRow = (await pool.query("SELECT id, description, connection_hash FROM reports WHERE phone = $1", [phone])).rows[0];
  assert.equal(privateRow.description, description);
  assert.match(privateRow.connection_hash, /^[0-9a-f]{64}$/);
  await pool.query("UPDATE reports SET visibility = 'hidden' WHERE id = $1", [privateRow.id]);
  await pool.query("UPDATE review_requests SET status = 'reviewed' WHERE phone = $1", [phone]);
  assert.equal((await (await fetch(baseUrl + "/api/community/search?" + encoded)).json()).total, 0);

  for (let counter = 0; counter < 3; counter += 1) {
    assert.equal((await jsonRequest("/api/community/reports", payload)).status, 200);
  }
  assert.equal((await jsonRequest("/api/community/reports", payload)).status, 429);
  assert.equal((await jsonRequest("/api/community/review", { phone, reason: "other" })).status, 201);

  const day = new Date("2040-03-21T01:00:02Z");
  const timed = createCommunityStore({ pool, abuseSecret, clock: () => day });
  await pool.query("UPDATE reports SET report_day = '2040-03-17' WHERE id = $1", [privateRow.id]);
  await timed.submit({ ...payload, category: "spam" }, "198.51.100.2");
  assert.equal((await pool.query("SELECT connection_hash FROM reports WHERE id = $1", [privateRow.id])).rows[0].connection_hash, null);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM abuse_windows")).rows[0].n, 1);
  console.log("PostgreSQL migration, concurrency, persistence, visibility, privacy, rate caps, and pruning passed.");
} finally {
  try {
    await closeApp();
    if (created) await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
  } finally {
    await admin.end();
  }
}
