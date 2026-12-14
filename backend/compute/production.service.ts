import { rawHttpContract } from "@prisma/composer/http";
import node from "@prisma/composer/node";
import { secretString } from "@prisma/composer/zod";
import { compute } from "@prisma/composer-prisma-cloud";
import { z } from "zod";
import { productionSettings } from "./production.settings.ts";

const settings = Object.fromEntries(
  productionSettings.map((name) => [name, secretString().optional()]),
);

export default compute({
  name: "web",
  deps: {},
  input: z.object({ databaseUrl: secretString(), ...settings }),
  build: node({ module: import.meta.url, dir: "./dist-production", entry: "server.mjs" }),
  expose: { http: rawHttpContract },
});
