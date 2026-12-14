import { cp, mkdir, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";

const production = process.argv[2] === "production";
const output = production ? "dist-production" : "dist";
const entry = production ? "production.server.ts" : "server.ts";

await rm(output, { recursive: true, force: true });
await mkdir(output);
execFileSync("bun", ["build", entry, "--target=bun", `--outfile=${output}/server.mjs`], { stdio: "inherit" });
await cp("../public", `${output}/public`, { recursive: true });
await cp("../../docs", `${output}/storefront`, { recursive: true });
if (!production) {
  await mkdir(`${output}/sql`);
  for (const file of ["schema.sql", "business-schema.sql", "staff-sessions-schema.sql", "staff-recovery-schema.sql"]) {
    await cp(`../${file}`, `${output}/sql/${file}`);
  }
}
