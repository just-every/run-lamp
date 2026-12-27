import type { AffectedRecord, AvailabilityReport } from "./types";

/** Built-in Courier needs no remote font. Non-ASCII code points are shown
 * explicitly, rather than silently replacing names; ActualText retains Unicode
 * for accessible extraction. All emitted bytes are ASCII, so xref offsets agree. */
function visibleCharacter(character: string): string {
  const code = character.codePointAt(0)!;
  return code >= 32 && code <= 126 ? character : /\s/u.test(character) ? " " : `[U+${code.toString(16).toUpperCase().padStart(4, "0")}]`;
}
const literal = (value: string) => value.replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)");
function unicodeHex(value: string): string {
  return "FEFF" + Array.from({ length: value.length }, (_, index) => value.charCodeAt(index).toString(16).padStart(4, "0")).join("");
}
function lines(...paragraphs: string[]) {
  return paragraphs.flatMap(original => {
    // Wrap at words where possible, without splitting a printed [U+...] marker.
    const characters = Array.from(original, visibleCharacter), wrapped = [];
    let start = 0;
    do {
      let end = start, boundary = start, width = 0;
      while (end < characters.length && width + characters[end].length <= 88) {
        const character = characters[end++];
        width += character.length;
        if (character === " " || character.length > 1) boundary = end;
      }
      if (end < characters.length && boundary > start) end = boundary;
      wrapped.push({ text: characters.slice(start, end).join(""), original: start === 0 ? original : "" });
      start = end;
    } while (start < characters.length);
    return wrapped;
  });
}

function reportPages(report: AvailabilityReport) {
  // Loose sheets must identify the same component and observation window as the first page.
  const summary = lines(
    `Availability report - ${report.basis} uptime from reported status history and corrections`,
    `${report.component.name} (${report.component.id})`, `${report.period} - ${report.timezone}`,
    `${report.startsAt} inclusive to ${report.endsAt} exclusive`, `Observed through ${report.observedUntil}; generated ${report.generatedAt}`,
    `Uptime: ${report.uptime ?? "No data"}`, `Downtime minutes: ${report.downtimeMinutes ?? "No data"}`,
    `Tracking since: ${report.trackingSince ?? "No data"}; ${report.coverageDays} whole ${report.coverageDays === 1 ? "day" : "days"} covered`,
  );
  const continuation = [...summary, ...lines("",
    "Downtime is weighted over tracked time. Maintenance alone does not mean downtime.", "")];
  let page = [...summary, ...lines("", report.method, "")];
  const pages = [page];
  function section(name: string, records: AffectedRecord[]) {
    const heading = `${name} (${records.length})`;
    if (!records.length) page.push(...lines(heading));
    for (const [index, record] of records.entries()) {
      const row = lines(`${record.reference} | ${record.title} | ${record.state}`, `${record.id} | ${record.startsAt} to ${record.endsAt ?? "ongoing"}`);
      const prefix = index === 0 ? lines(heading) : [];
      // Keep both parts of a record together, including its heading on the first row.
      // Leave two more lines above the footer for a trailing empty section.
      if (page.length + prefix.length + row.length > 48) {
        page = [...continuation, ...lines(index === 0 ? heading : `${name} (continued, ${records.length} total)`)];
        pages.push(page);
      } else page.push(...prefix);
      page.push(...row);
    }
    page.push(...lines(""));
  }
  section("Incidents", report.incidents);
  section("Maintenance", report.maintenance);
  return pages;
}

export function availabilityPdf(report: AvailabilityReport): Uint8Array<ArrayBuffer> {
  const pages = reportPages(report);
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "", "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>"];
  const pageIds: number[] = [];
  for (const [index, page] of pages.entries()) {
    const pageId = objects.length + 1, streamId = pageId + 1;
    pageIds.push(pageId);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${streamId} 0 R >>`);
    const body = [
      "BT /F1 10 Tf 36 756 Td 14 TL",
      ...page.map(line => `/Span << /ActualText <${unicodeHex(line.original)}> >> BDC (${literal(line.text)}) Tj EMC T*`),
      "ET",
      "BT /F1 9 Tf 36 50 Td (Characters outside ASCII are displayed as [U+code point]; Unicode text is retained for extraction.) Tj ET",
      `BT /F1 9 Tf 36 30 Td (Page ${index + 1} of ${pages.length}) Tj ET\n`,
    ].join("\n");
    objects.push(`<< /Length ${body.length} >>\nstream\n${body}endstream`);
  }
  objects[1] = `<< /Type /Pages /Count ${pages.length} /Kids [${pageIds.map(id => `${id} 0 R`).join(" ")}] >>`;
  let document = "%PDF-1.4\n", offsets = [0];
  objects.forEach((object, index) => { offsets.push(document.length); document += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = document.length;
  document += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(document);
}
