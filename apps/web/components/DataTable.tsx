"use client";

import { useId, useState, type ReactNode } from "react";

export type SortDirection = "asc" | "desc";

/** A value that a column can sort on. `null` and `undefined` always sort last. */
export type DataTableSortValue = string | number | bigint | null | undefined;

export interface DataTableColumn<Row> {
  /** Stable identifier, used for sorting and column visibility. */
  id: string;
  /** Text shown in the header cell. */
  header: string;
  /** Renders the cell for one row. */
  cell: (row: Row) => ReactNode;
  /**
   * Value to sort the column by. A column without this value is not sortable
   * unless `sortable` is set to `false` to hide the sort button as well.
   */
  sortValue?: (row: Row) => DataTableSortValue;
  /** Set to `false` to keep a column with `sortValue` unsortable in the table. */
  sortable?: boolean;
  /** Hide this column until the visitor shows it again. */
  defaultHidden?: boolean;
  /** Set to `false` to always show this column and leave it out of the column menu. */
  canHide?: boolean;
  /** Tooltip on the header cell, for example a longer explanation of a metric. */
  headerTitle?: string;
  /** `"end"` right-aligns the header and cells, for numbers. */
  align?: "start" | "end";
}

export interface DataTableSort {
  columnId: string;
  direction: SortDirection;
}

export interface DataTableProps<Row> {
  columns: readonly DataTableColumn<Row>[];
  rows: readonly Row[];
  /** Accessible table label. Used as the caption when `caption` is not set. */
  label: string;
  /** Optional visible caption. The table still needs a caption for screen readers. */
  caption?: string;
  /** Initial sort order. Ignored when the column is not sortable. */
  initialSort?: DataTableSort;
  /** React key for a row. Defaults to the row index. */
  rowKey?: (row: Row, index: number) => string | number;
  /** Shown in place of the rows when `rows` is empty. */
  emptyMessage?: string;
}

function isEmptyValue(value: DataTableSortValue): value is null | undefined {
  return value === null || value === undefined;
}

/**
 * Orders two sort values ascending: text compares without case and with
 * numbers inside it, numbers and bigints compare by size, and empty values
 * move to the end.
 */
export function compareSortValues(a: DataTableSortValue, b: DataTableSortValue): number {
  if (isEmptyValue(a) && isEmptyValue(b)) return 0;
  if (isEmptyValue(a)) return 1;
  if (isEmptyValue(b)) return -1;
  if (typeof a === "string" && typeof b === "string") {
    return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
  }
  if (typeof a === "string" || typeof b === "string") {
    return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
  }
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function sortableColumn<Row>(
  columns: readonly DataTableColumn<Row>[],
  columnId: string,
): DataTableColumn<Row> | undefined {
  const column = columns.find((c) => c.id === columnId);
  if (!column || column.sortable === false || !column.sortValue) return undefined;
  return column;
}

/** Returns a sorted copy of `rows`. Empty sort values stay last in both directions. */
export function sortRows<Row>(
  rows: readonly Row[],
  columns: readonly DataTableColumn<Row>[],
  sort: DataTableSort | null,
): Row[] {
  if (!sort) return [...rows];
  const column = sortableColumn(columns, sort.columnId);
  const getValue = column?.sortValue;
  if (!getValue) return [...rows];
  const sign = sort.direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const va = getValue(a);
    const vb = getValue(b);
    if (isEmptyValue(va) && isEmptyValue(vb)) return 0;
    if (isEmptyValue(va)) return 1;
    if (isEmptyValue(vb)) return -1;
    return compareSortValues(va, vb) * sign;
  });
}

/** Flips the direction of the active column, or starts a new column ascending. */
export function nextSort<Row>(
  columns: readonly DataTableColumn<Row>[],
  current: DataTableSort | null,
  columnId: string,
): DataTableSort | null {
  if (!sortableColumn(columns, columnId)) return current;
  if (!current || current.columnId !== columnId) {
    return { columnId, direction: "asc" };
  }
  return { columnId, direction: current.direction === "asc" ? "desc" : "asc" };
}

/** Columns the visitor can see. Non-hideable columns are always visible. */
export function visibleColumns<Row>(
  columns: readonly DataTableColumn<Row>[],
  hidden: ReadonlySet<string>,
): DataTableColumn<Row>[] {
  return columns.filter((column) => column.canHide === false || !hidden.has(column.id));
}

/** Columns hidden before the visitor changes anything, keeping at least one visible. */
export function initialHiddenColumns<Row>(columns: readonly DataTableColumn<Row>[]): Set<string> {
  const hidden = new Set(
    columns.filter((c) => c.defaultHidden && c.canHide !== false).map((c) => c.id),
  );
  if (visibleColumns(columns, hidden).length === 0) {
    const first = columns[0];
    if (first) hidden.delete(first.id);
  }
  return hidden;
}

/**
 * Shows or hides a column. The last visible column cannot be hidden, and a
 * column with `canHide: false` is never hidden.
 */
export function toggleColumn<Row>(
  columns: readonly DataTableColumn<Row>[],
  hidden: ReadonlySet<string>,
  columnId: string,
): Set<string> {
  const next = new Set(hidden);
  const column = columns.find((c) => c.id === columnId);
  if (!column) return next;
  if (next.has(columnId)) {
    next.delete(columnId);
    return next;
  }
  if (column.canHide === false) return next;
  if (visibleColumns(columns, next).length <= 1) return next;
  next.add(columnId);
  return next;
}

/**
 * Responsive data table with sortable columns and a column visibility menu.
 * The table scrolls inside its own wrapper on narrow screens, sort buttons
 * work from the keyboard, and every column can be hidden except the last one.
 */
export function DataTable<Row>({
  columns,
  rows,
  label,
  caption,
  initialSort,
  rowKey,
  emptyMessage = "No rows to show.",
}: DataTableProps<Row>) {
  const menuId = useId();
  const [sort, setSort] = useState<DataTableSort | null>(() => {
    if (!initialSort) return null;
    return sortableColumn(columns, initialSort.columnId) ? initialSort : null;
  });
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => initialHiddenColumns(columns));

  const visible = visibleColumns(columns, hidden);
  const sorted = sortRows(rows, columns, sort);
  const hideable = columns.some((column) => column.canHide !== false);
  const captioned = caption ?? label;

  const onSort = (columnId: string) => {
    setSort((previous) => nextSort(columns, previous, columnId));
  };

  const onToggle = (columnId: string) => {
    setHidden((previous) => toggleColumn(columns, previous, columnId));
  };

  return (
    <div className="data-table">
      <div className="data-table-toolbar">
        {hideable ? (
          <details className="column-menu">
            <summary className="secondary column-menu-summary">
              Columns ({visible.length} of {columns.length})
            </summary>
            <fieldset className="column-menu-panel">
              <legend className="sr-only">Visible columns</legend>
              {columns.map((column) => {
                if (column.canHide === false) return null;
                const shown = !hidden.has(column.id);
                const onlyVisible = shown && visible.length <= 1;
                return (
                  <label key={column.id} htmlFor={`${menuId}-${column.id}`}>
                    <input
                      id={`${menuId}-${column.id}`}
                      type="checkbox"
                      checked={shown}
                      disabled={onlyVisible}
                      onChange={() => onToggle(column.id)}
                    />
                    <span>{column.header}</span>
                  </label>
                );
              })}
              <p className="sub column-menu-hint">At least one column stays visible.</p>
            </fieldset>
          </details>
        ) : null}
        <p className="sr-only" role="status" aria-live="polite">
          {visible.length} of {columns.length} columns visible.
        </p>
      </div>

      <div className="table-wrap">
        <table className="data-table-table">
          <caption className={caption ? "data-table-caption" : "sr-only"}>{captioned}</caption>
          <thead>
            <tr>
              {visible.map((column) => {
                const active = sort?.columnId === column.id;
                const sortable = column.sortable !== false && Boolean(column.sortValue);
                const ariaSort = active
                  ? sort.direction === "asc"
                    ? "ascending"
                    : "descending"
                  : "none";
                const nextLabel = active && sort.direction === "asc" ? "descending" : "ascending";
                return (
                  <th
                    key={column.id}
                    scope="col"
                    title={column.headerTitle}
                    aria-sort={sortable ? ariaSort : undefined}
                    className={column.align === "end" ? "num" : undefined}
                  >
                    {sortable ? (
                      <button
                        type="button"
                        className="sort-btn"
                        title={
                          active
                            ? `Sort ${column.header} ${nextLabel}`
                            : `Sort ${column.header} ascending`
                        }
                        onClick={() => onSort(column.id)}
                      >
                        {column.header}
                        <span className="sort-indicator" aria-hidden="true">
                          {active ? (sort.direction === "asc" ? "↑" : "↓") : "↕"}
                        </span>
                      </button>
                    ) : (
                      column.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {sorted.length === 0 ? (
              <tr>
                <td className="data-table-empty" colSpan={visible.length}>
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              sorted.map((row, index) => (
                <tr key={rowKey ? rowKey(row, index) : index}>
                  {visible.map((column) => (
                    <td key={column.id} className={column.align === "end" ? "num" : undefined}>
                      {column.cell(row)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
