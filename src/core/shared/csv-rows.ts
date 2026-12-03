export function csvRows(text: string) {
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false, afterQuote = false;
  const input = text.replace(/^\uFEFF/u, "");
  for (let index = 0; index < input.length; index += 1) {
    const character = input[index]!;
    if (quoted) {
      if (character === '"' && input[index + 1] === '"') { field += '"'; index += 1; }
      else if (character === '"') { quoted = false; afterQuote = true; }
      else field += character;
    } else if (character === ",") { row.push(field); field = ""; afterQuote = false; }
    else if (character === "\n" || character === "\r") {
      row.push(field); rows.push(row); row = []; field = ""; afterQuote = false;
      if (character === "\r" && input[index + 1] === "\n") index += 1;
    } else if (character === '"' && field.length === 0 && !afterQuote) quoted = true;
    else {
      if (character === '"' || afterQuote) throw new Error(`CSV row ${rows.length + 1} has an invalid quoted field.`);
      field += character;
    }
  }
  if (quoted) throw new Error("The CSV has an unclosed quoted field.");
  if (field || row.length || afterQuote) { row.push(field); rows.push(row); }
  return rows;
}
