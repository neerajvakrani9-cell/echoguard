import "dotenv/config";
import { readdir, readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { createPool } from "../services/database.js";

const folder = new URL("../migrations/", import.meta.url);

export async function migrate(pool) {
  const migrations = (await readdir(folder)).filter((name) => /^\d{3}-[\w-]+\.sql$/.test(name)).sort();
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(41293, hashtext(current_schema()))");
    await client.query(`
      CREATE TABLE IF NOT EXISTS echoguard_migrations (
        name text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    const { rows } = await client.query("SELECT name FROM echoguard_migrations");
    const applied = new Set(rows.map(({ name }) => name));
    for (const name of migrations) {
      if (applied.has(name)) continue;
      await client.query(await readFile(new URL(name, folder), "utf8"));
      await client.query("INSERT INTO echoguard_migrations (name) VALUES ($1)", [name]);
    }
    await client.query("COMMIT");
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}

async function main() {
  let pool;
  try {
    if (!process.env.DATABASE_URL) {
      console.error("Set DATABASE_URL before running migrations.");
      process.exitCode = 1;
      return;
    }
    pool = createPool(process.env.DATABASE_URL);
    await migrate(pool);
    console.log("EchoGuard migrations are up to date.");
  } catch {
    console.error("Migration failed. Check the database URL, TLS settings, and schema permissions.");
    process.exitCode = 1;
  } finally {
    await pool?.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
