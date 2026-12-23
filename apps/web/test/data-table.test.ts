import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  DataTable,
  compareSortValues,
  initialHiddenColumns,
  nextSort,
  sortRows,
  toggleColumn,
  visibleColumns,
  type DataTableColumn,
} from "../components/DataTable";

interface Row {
  id: string;
  name: string;
  amount: bigint | null;
}

const ROWS: Row[] = [
  { id: "a", name: "beta", amount: 20n },
  { id: "b", name: "Alpha", amount: null },
  { id: "c", name: "gamma", amount: 100n },
];

const COLUMNS: DataTableColumn<Row>[] = [
  { id: "name", header: "Name", cell: (row) => row.name, sortValue: (row) => row.name },
  {
    id: "amount",
    header: "Amount",
    cell: (row) => row.amount ?? "—",
    sortValue: (row) => row.amount,
  },
  { id: "note", header: "Note", cell: () => "fixed", canHide: false, defaultHidden: true },
];

describe("compareSortValues", () => {
  it("orders text without case and with embedded numbers", () => {
    expect(compareSortValues("alpha", "Beta")).toBeLessThan(0);
    expect(compareSortValues("item 2", "item 10")).toBeLessThan(0);
  });

  it("orders numbers and bigints by size", () => {
    expect(compareSortValues(2n, 10n)).toBeLessThan(0);
    expect(compareSortValues(9, 3)).toBeGreaterThan(0);
  });

  it("puts empty values last", () => {
    expect(compareSortValues(null, "a")).toBeGreaterThan(0);
    expect(compareSortValues(undefined, 1n)).toBeGreaterThan(0);
    expect(compareSortValues(null, undefined)).toBe(0);
  });
});

describe("sortRows", () => {
  it("sorts a copy ascending and descending by column", () => {
    const asc = sortRows(ROWS, COLUMNS, { columnId: "name", direction: "asc" });
    expect(asc.map((row) => row.id)).toEqual(["b", "a", "c"]);
    expect(ROWS.map((row) => row.id)).toEqual(["a", "b", "c"]);

    const desc = sortRows(ROWS, COLUMNS, { columnId: "name", direction: "desc" });
    expect(desc.map((row) => row.id)).toEqual(["c", "a", "b"]);
  });

  it("keeps empty values last in both directions", () => {
    const asc = sortRows(ROWS, COLUMNS, { columnId: "amount", direction: "asc" });
    expect(asc.map((row) => row.id)).toEqual(["a", "c", "b"]);
    const desc = sortRows(ROWS, COLUMNS, { columnId: "amount", direction: "desc" });
    expect(desc.map((row) => row.id)).toEqual(["c", "a", "b"]);
  });

  it("ignores columns that are not sortable", () => {
    expect(sortRows(ROWS, COLUMNS, { columnId: "note", direction: "asc" })).toEqual(ROWS);
    expect(sortRows(ROWS, COLUMNS, null)).toEqual(ROWS);
  });
});

describe("nextSort", () => {
  it("starts a column ascending and then flips it", () => {
    const first = nextSort(COLUMNS, null, "name");
    expect(first).toEqual({ columnId: "name", direction: "asc" });
    expect(nextSort(COLUMNS, first, "name")).toEqual({ columnId: "name", direction: "desc" });
    expect(nextSort(COLUMNS, { columnId: "name", direction: "desc" }, "amount")).toEqual({
      columnId: "amount",
      direction: "asc",
    });
  });

  it("keeps the current sort when the column is not sortable", () => {
    const current = { columnId: "name", direction: "asc" as const };
    expect(nextSort(COLUMNS, current, "note")).toBe(current);
  });
});

describe("column visibility", () => {
  it("starts with default-hidden columns hidden unless every column would be hidden", () => {
    expect([...initialHiddenColumns(COLUMNS)]).toEqual([]);
    const onlyOptional: DataTableColumn<Row>[] = [
      { ...COLUMNS[0]!, defaultHidden: true },
      { ...COLUMNS[1]!, defaultHidden: true },
    ];
    expect([...initialHiddenColumns(onlyOptional)]).toEqual(["amount"]);
  });

  it("hides and shows columns but never hides the last visible one", () => {
    let hidden = new Set<string>();
    hidden = toggleColumn(COLUMNS, hidden, "name");
    expect(visibleColumns(COLUMNS, hidden).map((column) => column.id)).toEqual(["amount", "note"]);
    hidden = toggleColumn(COLUMNS, hidden, "amount");
    expect(visibleColumns(COLUMNS, hidden).map((column) => column.id)).toEqual(["note"]);
    hidden = toggleColumn(COLUMNS, hidden, "note");
    expect(visibleColumns(COLUMNS, hidden).map((column) => column.id)).toEqual(["note"]);
    hidden = toggleColumn(COLUMNS, hidden, "name");
    expect(visibleColumns(COLUMNS, hidden).map((column) => column.id)).toEqual(["name", "note"]);
    hidden = toggleColumn(COLUMNS, hidden, "amount");
    expect(visibleColumns(COLUMNS, hidden)).toHaveLength(3);
  });
});

describe("DataTable", () => {
  it("renders the initial sort, caption and sort buttons", () => {
    const html = renderToStaticMarkup(
      createElement(DataTable<Row>, {
        columns: COLUMNS,
        rows: ROWS,
        label: "Assets",
        caption: "Asset balances",
        initialSort: { columnId: "amount", direction: "desc" },
        rowKey: (row) => row.id,
      }),
    );
    expect(html).toContain('<caption class="data-table-caption">Asset balances</caption>');
    expect(html).toContain('aria-sort="descending"');
    expect(html).toContain("Columns (3 of 3)");
    expect(html.indexOf("gamma")).toBeLessThan(html.indexOf("beta"));
    expect(html.indexOf("beta")).toBeLessThan(html.indexOf("Alpha"));
  });

  it("renders the empty message when there are no rows", () => {
    const html = renderToStaticMarkup(
      createElement(DataTable<Row>, {
        columns: COLUMNS,
        rows: [],
        label: "Assets",
        emptyMessage: "No assets yet.",
      }),
    );
    expect(html).toContain("No assets yet.");
  });
});
