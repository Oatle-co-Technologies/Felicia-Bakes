import { rawHttpContract } from "@prisma/composer/http";
import node from "@prisma/composer/node";
import { secretString } from "@prisma/composer/zod";
import { compute, rawPostgres } from "@prisma/composer-prisma-cloud";
import { z } from "zod";

export default compute({
  name: "web",
  deps: { database: rawPostgres() },
  input: z.object({ staffPassword: secretString() }),
  build: node({ module: import.meta.url, dir: "./dist", entry: "server.mjs" }),
  expose: { http: rawHttpContract },
});
