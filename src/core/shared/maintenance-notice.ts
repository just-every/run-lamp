/** Read frozen notice text, including older notices with an internal reference.
 * Customer-facing surfaces already show the window title above its details. */
export function maintenanceNoticeDetails(body: string, reference: string | null, title: string) {
  const legacyHeading = reference ? `${reference}: ${title}` : title;
  const heading = body.startsWith(legacyHeading) ? legacyHeading : title;
  // A notice sent under an earlier title keeps that title as its heading.
  const earlierHeading = body.indexOf("\n\nWho is affected: ");
  const content = body === heading ? "" : body.startsWith(`${heading}\n\n`) ? body.slice(heading.length).trimStart()
    : earlierHeading > 0 ? body.slice(earlierHeading).trimStart() : body;
  return content.split(/\n\s*\n/).filter(Boolean).map(paragraph => {
    const match = /^(Who is affected|Customer impact|Reason): ([\s\S]*)$/.exec(paragraph);
    return { label: match?.[1] ?? null, value: match?.[2] ?? paragraph };
  });
}
