import { applyPublicHeaders } from "./routes";

export async function answerPublicAccessibilityReport(request: Request, origin: string) {
  const { bodies } = await import("virtual:lamp-docs/bodies");
  const report = bodies["accessibility/vpat"];
  const headers = new Headers({ "Content-Type": "text/html; charset=utf-8" });
  applyPublicHeaders(headers, origin);
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Accessibility report · Lamp</title><link rel="stylesheet" href="/assets/status-page.css"></head><body class="lamp-public"><main class="page public-vpat"><p><a href="/">Back to status</a></p><h1>Lamp accessibility conformance report</h1>${report.html}</main></body></html>`;
  return new Response(request.method === "HEAD" ? null : html, { headers });
}
