// RFC 4180 CSV reader for the government source files. Quoted fields may hold
// commas, doubled quotes and line breaks (Safercar_data.csv has 17,561
// physical lines but fewer records because concern text wraps).

/** @returns {{ header: string[], records: string[][] }} */
export function parseCsv(text) {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
      continue;
    }
    if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else if (c !== "\r") field += c;
  }
  if (quoted) throw new Error("csv_unterminated_quote");
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  const header = (rows.shift() ?? []).map((h) => h.trim());
  return { header, records: rows.filter((r) => !(r.length === 1 && r[0] === "")) };
}

/** Column accessor by header name; throws on a name the header does not carry. */
export function columns(header) {
  const at = new Map(header.map((h, i) => [h, i]));
  return (name) => {
    const i = at.get(name);
    if (i === undefined) throw new Error(`csv_missing_column:${name}`);
    return (record) => record[i] ?? "";
  };
}
