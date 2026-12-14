import { access, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { createApp } from "../server.js";
import { createMailbox } from "../mailbox.js";
import service from "./production.service.ts";
import { handleDomainRequest } from "./domain-routing.mjs";
import { productionSettings } from "./production.settings.ts";

const assetRoot = fileURLToPath(new URL(".", import.meta.url));
const storefrontRoot = fileURLToPath(new URL("./storefront/", import.meta.url));
await Promise.all([
  access(new URL("./storefront/index.html", import.meta.url)),
  access(new URL("./public/dashboard.html", import.meta.url)),
]);

const input = service.input();
const settings = Object.fromEntries(
  productionSettings.map((name) => [name, input[name]?.expose()]),
);
for (const key of ["STAFF_OWNER_PASSWORD", "STAFF_DEVELOPER_PASSWORD", "MAILBOX_PASSWORD", "BREVO_API_KEY"]) {
  if (!settings[key] && !settings[`${key}_B64`]) throw new Error(`Missing production setting: ${key}`);
}
for (const key of ["MAIL_CONNECTION_ENABLED", "MAIL_SEND_ENABLED", "STAFF_RECOVERY_ENABLED"]) {
  if (settings[key] !== "true") throw new Error(`Preserve the current setting: ${key}=true`);
}
if (settings.MAIL_SEND_TRANSPORT !== "brevo") throw new Error("The existing dashboard sends mail with Brevo.");

const origin = new URL(settings.DASHBOARD_ORIGIN || service.origin()).origin;
const env = {
  ...settings,
  DASHBOARD_ORIGIN: origin,
  DASHBOARD_DEMO: "false",
  DASHBOARD_DEMO_SHOWCASE: "false",
  NODE_ENV: "production",
  RENDER: undefined,
};

const pool = new Pool({
  connectionString: input.databaseUrl.expose(),
  max: 5,
  connectionTimeoutMillis: 10_000,
  idleTimeoutMillis: 10_000,
});
await pool.query("SELECT 1 FROM public.orders LIMIT 0");
if (env.ORDER_WORKFLOW_ENABLED === "true") {
  await pool.query("SELECT agreed_total_cents, completed_at FROM public.orders LIMIT 0");
  await pool.query("SELECT 1 FROM public.order_payments LIMIT 0");
  await pool.query("SELECT 1 FROM public.order_notifications LIMIT 0");
}

const { app } = createApp({ pool, assetRoot, storefrontRoot, env, mail: createMailbox(env) });

const routing = {
  previewHostname: new URL(service.origin()).hostname,
  previewToken: settings.FELICIA_CUTOVER_TOKEN,
  maintenanceEnabled: settings.FELICIA_CUTOVER_MAINTENANCE === "true",
  maintenancePage: await readFile(new URL("./storefront/maintenance.html", import.meta.url)),
};
createServer((req, res) => {
  if (!handleDomainRequest(req, res, routing)) app(req, res);
}).listen(service.port(), "0.0.0.0");
