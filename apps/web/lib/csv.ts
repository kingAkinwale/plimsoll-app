/**
 * CSV helpers for exporting data tables.
 *
 * Rows are arrays of objects whose keys become the header. Values are
 * stringified with `String()`, so `bigint`, `Date`, `null` and `undefined`
 * all serialize sensibly. Fields containing commas, quotes or newlines are
 * wrapped in double quotes and any embedded quotes are doubled (RFC 4180).
 */

export interface CsvRow {
  [key: string]: unknown;
}

/** Escape a single CSV field per RFC 4180. */
export function escapeCsvField(value: unknown): string {
  const field = value === undefined || value === null ? "" : String(value);
  if (/[",\r\n]/.test(field)) {
    return `"${field.replace(/"/g, '""')}"`;
  }
  return field;
}

/** Convert an array of objects to an RFC 4180 CSV string. */
export function toCsvString<Row extends CsvRow>(rows: Row[]): string {
  if (rows.length === 0) return "";
  const first = rows[0];
  if (!first) return "";
  const headers = Object.keys(first);
  const lines = [headers.map(escapeCsvField).join(",")];
  for (const row of rows) {
    lines.push(headers.map((key) => escapeCsvField(row[key])).join(","));
  }
  return lines.join("\r\n");
}

/**
 * Download a CSV string as a file. Creates an in-memory blob URL, clicks a
 * hidden anchor, then revokes the URL. Returns true when the download was
 * initiated.
 */
export function downloadCsv(csv: string, filename: string): boolean {
  if (typeof document === "undefined" || typeof window === "undefined") return false;
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.download = filename;
  a.href = url;
  a.style.display = "none";
  document.body.appendChild(a);
  try {
    a.click();
    return true;
  } catch {
    return false;
  } finally {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }
}

/** Build a `YYYY-MM-DD` timestamp suffix for export filenames. */
export function exportFilename(prefix: string): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `${prefix}-${yyyy}-${mm}-${dd}.csv`;
}
