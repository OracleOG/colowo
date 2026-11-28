/** Small helpers for reading cells consistently across every Excel upload. */
import type ExcelJS from "exceljs";

/** Cell → trimmed text with non-breaking spaces normalised; null if empty. */
export function cellText(v: ExcelJS.CellValue): string | null {
  if (v === null || v === undefined) return null;
  let s: string;
  if (typeof v === "object") {
    if (v instanceof Date) s = v.toISOString().slice(0, 10);
    else if ("richText" in v) s = v.richText.map((r) => r.text).join("");
    else if ("result" in v) return cellText((v as ExcelJS.CellFormulaValue).result as ExcelJS.CellValue);
    else if ("text" in v) s = String((v as ExcelJS.CellHyperlinkValue).text);
    else if ("error" in v) s = String((v as ExcelJS.CellErrorValue).error);
    else s = String(v);
  } else s = String(v);
  s = s.replace(/ /g, " ").replace(/\s+/g, " ").trim();
  return s === "" ? null : s;
}

/** Numeric cells stay numbers (so 5000 isn't re-parsed from text). */
export function cellAmount(v: ExcelJS.CellValue): string | number | null {
  if (typeof v === "number") return v;
  if (v && typeof v === "object" && "result" in v && typeof v.result === "number") return v.result;
  return cellText(v);
}

/** A date cell (real Excel date, or text like 2026-11-28 / 28/11/2026) → YYYY-MM-DD. */
export function cellDate(v: ExcelJS.CellValue): string | null | "invalid" {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object" && "result" in v) return cellDate((v as ExcelJS.CellFormulaValue).result as ExcelJS.CellValue);
  const s = cellText(v);
  if (!s) return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s); // day/month/year, as written in Nigeria
  if (m) return valid(+m[3], +m[2], +m[1]);
  return "invalid";
}

function valid(y: number, mo: number, d: number): string | "invalid" {
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return "invalid";
  return dt.toISOString().slice(0, 10);
}

export const normHeader = (s: string) => s.toUpperCase().replace(/[^A-Z0-9 ]/g, "").replace(/\s+/g, " ").trim();

/** Find a header row containing all `required` labels; returns column numbers by label. */
export function findHeaderRow(ws: ExcelJS.Worksheet, labels: Record<string, string[]>, required: string[]) {
  for (let r = 1; r <= Math.min(ws.rowCount, 30); r++) {
    const cols: Record<string, number> = {};
    ws.getRow(r).eachCell({ includeEmpty: false }, (cell, c) => {
      const t = cellText(cell.value);
      if (!t) return;
      const n = normHeader(t);
      for (const [key, options] of Object.entries(labels)) if (cols[key] === undefined && options.includes(n)) cols[key] = c;
    });
    if (required.every((k) => cols[k] !== undefined)) return { row: r, cols };
  }
  return null;
}
