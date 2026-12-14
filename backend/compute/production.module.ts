import { appRoot } from "@prisma/composer";
import { publicUrl, variable } from "@prisma/composer-prisma-cloud";
import web from "./production.service.ts";
import { productionSettings } from "./production.settings.ts";

export default appRoot("felicia-bakes-web", ({ provision }) => {
  const databaseUrl = provision(variable.secret({ name: "FELICIA_DATABASE_URL" }));
  const settings = Object.fromEntries(
    productionSettings.map((name) => [name, provision(variable.secret({ name }))]),
  );
  const server = provision(web, { input: { databaseUrl, ...settings } });
  provision(publicUrl({ id: "productionSite", url: publicUrl.prismaBuild(), target: server.http }));
});
