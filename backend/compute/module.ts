import { appRoot } from "@prisma/composer";
import { publicUrl, rawPostgres, variable } from "@prisma/composer-prisma-cloud";
import web from "./service.ts";

export default appRoot("felicia-bakes-staging", ({ provision }) => {
  const database = provision(rawPostgres({ name: "staging-database" }), { id: "database" });
  const staffPassword = provision(variable.secret({ name: "STAGING_STAFF_PASSWORD" }));
  const server = provision(web, { deps: { database }, input: { staffPassword } });
  provision(publicUrl({ id: "stageSite", url: publicUrl.prismaBuild(), target: server.http }));
});
