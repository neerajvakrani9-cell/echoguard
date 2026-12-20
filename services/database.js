import { readFileSync } from "node:fs";
import pg from "pg";

export function createPool(databaseUrl, overrides = {}) {
  const url = new URL(databaseUrl);
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname) {
    throw new Error("Invalid database configuration");
  }
  // Prevent connection string options from redirecting the validated host or
  // overriding connection limits and TLS settings set below.
  const allowed = new Set(["sslmode", "sslrootcert", "sslcert", "sslkey"]);
  for (const key of url.searchParams.keys()) {
    if (!allowed.has(key) || url.searchParams.getAll(key).length !== 1) {
      throw new Error("Unsupported database connection option");
    }
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  const mode = url.searchParams.get("sslmode");
  const tlsFiles = ["sslrootcert", "sslcert", "sslkey"].some((key) => url.searchParams.has(key));
  if (mode && mode !== "verify-full" && !(mode === "disable" && local && !tlsFiles)) {
    throw new Error("Database TLS must use verify-full on remote connections");
  }
  let ssl = false;
  if (!local || mode === "verify-full" || tlsFiles) {
    ssl = { rejectUnauthorized: true };
    for (const [parameter, property] of [
      ["sslrootcert", "ca"], ["sslcert", "cert"], ["sslkey", "key"],
    ]) {
      const path = url.searchParams.get(parameter);
      if (path) ssl[property] = readFileSync(path);
    }
  }
  // node-postgres replaces an explicit TLS object when the URL contains
  // TLS options, so pass the validated options in a single place.
  url.search = "";
  const pool = new pg.Pool({
    ...overrides,
    connectionString: url.toString(),
    ssl,
    max: 5,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 10_000,
    statement_timeout: 8_000,
  });
  pool.on("error", () => console.error("An idle community database connection failed."));
  return pool;
}
