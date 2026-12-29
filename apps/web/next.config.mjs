import { startupEvent } from "@matka/contracts";
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_SERVER } from "next/constants.js";

// Nobody may show our pages inside theirs. The referrer keeps our address, which Bunny needs,
// and drops the page.
const headers = Object.entries({
  "Content-Security-Policy": "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Strict-Transport-Security": "max-age=31536000",
}).map(([key, value]) => ({ key, value }));

export default function config(phase) {
  if (phase === PHASE_DEVELOPMENT_SERVER || phase === PHASE_PRODUCTION_SERVER) {
    console.log(JSON.stringify(startupEvent("web", process.env.MATKA_ENV)));
  }
  return {
    poweredByHeader: false,
    headers: async () => [{ source: "/:path*", headers }],
  };
}
