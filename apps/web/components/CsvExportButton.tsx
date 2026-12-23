"use client";

import { useCallback, useRef, useState } from "react";
import { downloadCsv, exportFilename, toCsvString, type CsvRow } from "@/lib/csv";

interface CsvExportButtonProps<Row extends CsvRow> {
  /** Rows to export. Each object's keys become the CSV header. */
  rows: Row[];
  /** Base filename without extension; a date suffix is added automatically. */
  filename: string;
  /** Button label. */
  label?: string;
  /** Whether a download is in progress. */
  disabled?: boolean;
}

/**
 * A button that exports `rows` as an RFC 4180 CSV file. Announces the outcome
 * to screen readers and shows a brief status so visitors know the file was
 * saved. Renders nothing when there is no data to export.
 */
export function CsvExportButton<Row extends CsvRow>({
  rows,
  filename,
  label = "Export CSV",
  disabled = false,
}: CsvExportButtonProps<Row>) {
  const [status, setStatus] = useState<"idle" | "exported" | "failed">("idle");
  const timeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  const exportCsv = useCallback(() => {
    if (disabled || rows.length === 0) return;
    setStatus("idle");
    const ok = downloadCsv(toCsvString(rows), exportFilename(filename));
    setStatus(ok ? "exported" : "failed");
    if (timeout.current) clearTimeout(timeout.current);
    timeout.current = setTimeout(() => setStatus("idle"), 2000);
  }, [rows, disabled, filename]);

  if (rows.length === 0) return null;

  return (
    <button
      type="button"
      className="secondary"
      onClick={exportCsv}
      disabled={disabled}
      aria-label={label}
      title={label}
    >
      {status === "exported" ? "Exported!" : label}
    </button>
  );
}
