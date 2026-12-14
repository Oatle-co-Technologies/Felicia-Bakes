const assert = require("node:assert/strict");
const test = require("node:test");

async function route({ host = "feliciabakes.co.za", url = "/", headers, maintenance = true } = {}) {
  const { handleDomainRequest } = await import("../compute/domain-routing.mjs");
  const result = { code: 200, headers: {}, body: "" };
  result.handled = handleDomainRequest(
    { url, headers: { host, ...headers } },
    {
      writeHead(code, supplied) {
        result.code = code;
        Object.assign(result.headers, supplied);
      },
      setHeader(name, value) { result.headers[name] = value; },
      end(body = "") { result.body = body; },
    },
    {
      previewHostname: "test.prisma.build",
      previewToken: "test-only-token",
      maintenanceEnabled: maintenance,
      maintenancePage: "Maintenance page",
    },
  );
  return result;
}

test("www redirects permanently while preserving the path, query, and origin", async () => {
  const result = await route({ host: "www.feliciabakes.co.za", url: "/pricing.html?ref=cutover%20check" });
  assert.equal(result.code, 308);
  assert.equal(result.headers.Location, "https://feliciabakes.co.za/pricing.html?ref=cutover%20check");
  assert.equal((await route({ host: "www.feliciabakes.co.za", url: "//example.invalid/" })).headers.Location,
    "https://feliciabakes.co.za//example.invalid/");
});

test("maintenance gates the storefront and quote API while preserving the staff routes and mail assets", async () => {
  for (const url of ["/", "/pricing.html", "/request-quote.html", "/orders"]) {
    const result = await route({ url });
    assert.equal(result.code, 503);
    assert.equal(result.body, "Maintenance page");
    assert.equal(result.headers["Cache-Control"], "no-store");
  }
  for (const url of ["/admin/", "/admin/api/session", "/healthz", "/images/felicia-bakes-bimi.svg"]) {
    assert.equal((await route({ url })).handled, false);
  }
  assert.equal((await route({ maintenance: false })).handled, false);
});

test("only the authenticated hosted preview can simulate the live domain", async () => {
  const headers = {
    "x-felicia-routing-host": "www.feliciabakes.co.za",
    "x-felicia-cutover-token": "test-only-token",
  };
  assert.equal((await route({ host: "test.prisma.build", headers })).code, 308);
  assert.equal((await route({ host: "test.prisma.build", headers: { ...headers, "x-felicia-cutover-token": "wrong" } })).code, 200);
  assert.equal((await route({ headers })).code, 200);
  assert.equal((await route({ headers: { "x-felicia-routing-host": "www.feliciabakes.co.za" } })).code, 503);
});
