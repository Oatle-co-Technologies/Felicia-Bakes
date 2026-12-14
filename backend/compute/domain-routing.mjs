import { timingSafeEqual } from "node:crypto";

const canonicalHost = "feliciabakes.co.za";
const wwwHost = `www.${canonicalHost}`;

function matchesToken(presented, expected) {
  if (typeof presented !== "string" || !expected) return false;
  const candidate = Buffer.from(presented);
  const token = Buffer.from(expected);
  return candidate.length === token.length && timingSafeEqual(candidate, token);
}

export function handleDomainRequest(req, res, options) {
  const requestHost = (req.headers.host || "").split(":")[0].toLowerCase();
  const privatePreview = matchesToken(req.headers["x-felicia-cutover-token"], options.previewToken);
  const previewHost = req.headers["x-felicia-routing-host"];
  const testingHost = privatePreview && requestHost === options.previewHostname &&
    (previewHost === canonicalHost || previewHost === wwwHost);
  const hostname = testingHost ? previewHost : requestHost;
  const requestUrl = req.url.startsWith("/") ? req.url : "/";
  const path = requestUrl.split("?", 1)[0];

  if (hostname === wwwHost) {
    res.writeHead(308, { Location: `https://${canonicalHost}${requestUrl}` });
    res.end();
    return true;
  }

  if (requestHost !== canonicalHost || privatePreview) {
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
  }
  if (privatePreview) res.setHeader("Cache-Control", "private, no-store");

  const operationalPath = path === "/healthz" || path === "/admin" || path.startsWith("/admin/") ||
    path === "/robots.txt" || path === "/sitemap.xml" || path.startsWith("/images/");
  if (options.maintenanceEnabled && hostname === canonicalHost && !operationalPath && !privatePreview) {
    res.writeHead(503, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Retry-After": "300",
    });
    res.end(options.maintenancePage);
    return true;
  }
  return false;
}
