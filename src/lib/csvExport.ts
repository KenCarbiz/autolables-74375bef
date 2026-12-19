// A cell that starts with = + - @ (or a tab or return) is run as a formula by
// spreadsheet apps. Stored vehicle text can come from a coworker's import, so
// such a cell is prefixed with an apostrophe; plain numbers are left alone.
const neutralize = (v: string): string =>
  /^[=+\-@\t\r]/.test(v) && !/^[+-]?\d+(\.\d+)?$/.test(v) ? `'${v}` : v;

const cell = (raw: string): string => {
  const v = neutralize(raw);
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
};

export const toCsv = (rows: string[][]): string => rows.map((r) => r.map(cell).join(",")).join("\r\n");

export const downloadCsv = (filename: string, rows: string[][]): void => {
  const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
};
