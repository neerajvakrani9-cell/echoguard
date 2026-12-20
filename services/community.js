import { createHmac } from "node:crypto";
import { parsePhoneNumberFromString } from "libphonenumber-js/max";
import { createPool } from "./database.js";

export const CATEGORIES = Object.freeze([
  { id: "impersonation", label: "Impersonation" },
  { id: "payment", label: "Payment or advance-fee request" },
  { id: "credentials", label: "Credential or identity request" },
  { id: "remote_access", label: "Remote access request" },
  { id: "spam", label: "Unwanted calls or messages" },
  { id: "other", label: "Other" },
].map(Object.freeze));

const categoryIds = new Set(CATEGORIES.map(({ id }) => id));
const reviewReasons = new Set(["misleading", "privacy", "other"]);

export class CommunityError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = "CommunityError";
    this.status = status;
    this.code = code;
  }
}

function unavailable() {
  return new CommunityError(503, "COMMUNITY_UNAVAILABLE", "Community reporting is unavailable.");
}

function invalid(message) {
  return new CommunityError(400, "INVALID_INPUT", message);
}

function normalizePhone(phone) {
  if (typeof phone !== "string" || phone.length > 40 || !/^\+[1-9][0-9 ().-]+$/.test(phone.trim())) {
    throw invalid("Use an international number beginning with + and a country code.");
  }
  const parsed = parsePhoneNumberFromString(phone.trim(), { extract: false });
  if (!parsed?.isValid()) throw invalid("Enter a valid international phone number.");
  return parsed.number;
}

function cleanDescription(description) {
  if (description === undefined) return null;
  if (typeof description !== "string" || [...description].length > 500 ||
      /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]|\p{Surrogate}/u.test(description)) {
    throw invalid("Use up to 500 characters of plain text for the description.");
  }
  return description.replace(/\s+/gu, " ").trim() || null;
}

const cap = `
  INSERT INTO abuse_windows (action, connection_hash, hour_start, attempts)
    VALUES ($1, $2, $3, 1)
  ON CONFLICT (action, connection_hash, hour_start)
    DO UPDATE SET attempts = abuse_windows.attempts + 1
    WHERE abuse_windows.attempts < 5
  RETURNING attempts`;

export function createCommunityStore({
  databaseUrl = process.env.DATABASE_URL,
  abuseSecret = process.env.REPORT_ABUSE_SECRET,
  pool: injectedPool,
  clock = () => new Date(),
} = {}) {
  let pool;
  const strongSecret = typeof abuseSecret === "string" && abuseSecret.trim().length >= 32;
  if (strongSecret && (databaseUrl || injectedPool)) {
    try {
      pool = injectedPool ?? createPool(databaseUrl);
    } catch {
      console.error("Invalid community database configuration.");
    }
  }

  function requirePool() {
    if (!pool) throw unavailable();
    return pool;
  }

  async function write(action, ip, operation) {
    if (typeof ip !== "string" || !ip) throw unavailable();
    const instant = clock().toISOString();
    const day = instant.slice(0, 10);
    const hour = instant.slice(0, 13) + ":00:00Z";
    const hash = createHmac("sha256", abuseSecret).update(day + "\n" + ip).digest("hex");
    const client = await requirePool().connect();
    let discard = false;
    try {
      await client.query("BEGIN");
      const attempts = await client.query(cap, [action, hash, hour]);
      if (!attempts.rowCount) {
        throw new CommunityError(429, "COMMUNITY_RATE_LIMIT", "Too many attempts. Try again after the current hour.");
      }
      const result = await operation(client, hash, day);
      await client.query(`
        DELETE FROM abuse_windows WHERE hour_start < ($1::date - 1)::timestamp AT TIME ZONE 'UTC'
      `, [day]);
      await client.query(`
        UPDATE reports SET connection_hash = NULL
        WHERE report_day < $1::date - 1 AND connection_hash IS NOT NULL
      `, [day]);
      await client.query("COMMIT");
      return result;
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

  return {
    configured: Boolean(pool),
    async search(input) {
      const db = requirePool();
      const phone = normalizePhone(input);
      const { rows } = await db.query(`
        SELECT category, count(*)::integer AS count, max(created_at) AS latest
        FROM reports WHERE phone = $1 AND visibility = 'visible'
        GROUP BY category ORDER BY count DESC, category
      `, [phone]);
      const categories = rows.map(({ category, count, latest }) => ({ category, count, latest }));
      return {
        phone,
        categories,
        total: categories.reduce((sum, { count }) => sum + count, 0),
        latest: rows.reduce((latest, row) => !latest || row.latest > latest ? row.latest : latest, null),
      };
    },
    async submit(body, ip) {
      requirePool();
      const phone = normalizePhone(body?.phone);
      const category = body?.category;
      if (!categoryIds.has(category)) throw invalid("Choose a report category.");
      if (body.consent !== true) throw invalid("Confirm consent before submitting a report.");
      const description = cleanDescription(body.description);
      return write("report", ip, async (client, hash, day) => {
        const result = await client.query(`
          INSERT INTO reports (phone, category, description, connection_hash, report_day)
          VALUES ($1, $2, $3, $4, $5)
          ON CONFLICT (phone, category, connection_hash, report_day) DO NOTHING
        `, [phone, category, description, hash, day]);
        return { duplicate: result.rowCount === 0, phone, category };
      });
    },
    async flag(body, ip) {
      requirePool();
      const phone = normalizePhone(body?.phone);
      const reason = body?.reason;
      if (!reviewReasons.has(reason)) throw invalid("Choose a reason for the review request.");
      return write("review", ip, async (client) => {
        await client.query("INSERT INTO review_requests (phone, reason) VALUES ($1, $2)", [phone, reason]);
        return { phone, reason };
      });
    },
    close() {
      return pool && !injectedPool ? pool.end() : Promise.resolve();
    },
  };
}
