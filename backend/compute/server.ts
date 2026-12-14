import { access, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { Pool } from "pg";
import { createApp } from "../server.js";
import service from "./service.ts";

const assetRoot = fileURLToPath(new URL(".", import.meta.url));
const storefrontRoot = fileURLToPath(new URL("./storefront/", import.meta.url));
await Promise.all([
  access(new URL("./storefront/index.html", import.meta.url)),
  access(new URL("./public/dashboard.html", import.meta.url)),
]);

const { database } = service.load();
const origin = service.origin();
const password = service.input().staffPassword.expose();
if (password.length < 16) throw new Error("Set a staging-only password with at least 16 characters.");

const pool = new Pool({
  connectionString: database.url,
  max: 3,
  connectionTimeoutMillis: 10_000,
  idleTimeoutMillis: 10_000,
});

const client = await pool.connect();
try {
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock(177705, 2)");
  const result = await client.query("SELECT to_regclass('public.felicia_staging_schema') AS initialized");
  if (!result.rows[0].initialized) {
    for (const file of ["schema.sql", "business-schema.sql", "staff-sessions-schema.sql", "staff-recovery-schema.sql"]) {
      const sql = await readFile(new URL(`./sql/${file}`, import.meta.url), "utf8");
      // The standalone scripts have their own transaction wrappers.
      await client.query(sql.replace(/^BEGIN;$/m, "").replace(/^COMMIT;$/m, ""));
    }
    await client.query("CREATE TABLE public.felicia_staging_schema (initialized_at timestamptz DEFAULT now())");
  }
  await client.query("COMMIT");
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
}

const { app } = createApp({
  pool,
  assetRoot,
  storefrontRoot,
  env: {
    NODE_ENV: origin.startsWith("https://") ? "production" : "development",
    DASHBOARD_ORIGIN: origin,
    STAFF_OWNER_EMAIL: "owner@example.invalid",
    STAFF_OWNER_PASSWORD: password,
  },
  notifyOrder: async () => ({ status: "staging-disabled" }),
});

createServer((req, res) => {
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  app(req, res);
}).listen(service.port(), "0.0.0.0");
