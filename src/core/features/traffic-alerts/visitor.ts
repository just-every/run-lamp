/** HIST-006 counts visits. A tool-health check names itself with exactly this user agent on a plain GET; it is
 * monitoring, not a visitor, so it is answered as usual and not counted. Any other request still counts, including
 * a HEAD, an agent that only contains or resembles this one, and every other monitor or crawler. */
const toolHealthAgent = "Run Edit Run tool health";

export function countsAsVisit(request: Request) {
  return !(request.method === "GET" && request.headers.get("user-agent") === toolHealthAgent);
}
