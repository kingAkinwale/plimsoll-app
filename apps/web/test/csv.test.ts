import { describe, expect, it } from "vitest";
import { escapeCsvField, toCsvString, type CsvRow } from "../lib/csv";

describe("escapeCsvField", () => {
  it("leaves plain values untouched", () => {
    expect(escapeCsvField("USDC")).toBe("USDC");
    expect(escapeCsvField(42)).toBe("42");
    expect(escapeCsvField(100n)).toBe("100");
  });

  it("turns null and undefined into empty strings", () => {
    expect(escapeCsvField(null)).toBe("");
    expect(escapeCsvField(undefined)).toBe("");
  });

  it("wraps values containing commas, quotes or newlines in quotes", () => {
    expect(escapeCsvField("a,b")).toBe('"a,b"');
    expect(escapeCsvField('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvField("line1\nline2")).toBe('"line1\nline2"');
  });

  it("doubles embedded quotes inside a wrapped field", () => {
    expect(escapeCsvField('he said "ok"')).toBe('"he said ""ok"""');
  });
});

describe("toCsvString", () => {
  it("returns an empty string for no rows", () => {
    expect(toCsvString([] as CsvRow[])).toBe("");
  });

  it("builds a header row and one row per object", () => {
    const rows: Array<{ tier: string; amount: string; bps: string }> = [
      { tier: "Transcribed", amount: "1,000", bps: "102.00%" },
      { tier: "Issuer-signed", amount: "2,000", bps: "204.00%" },
    ];
    expect(toCsvString(rows)).toBe(
      'tier,amount,bps\r\nTranscribed,"1,000",102.00%\r\nIssuer-signed,"2,000",204.00%',
    );
  });

  it("escapes fields within rows", () => {
    const rows: Array<{ name: string; note: string }> = [
      { name: "O'Hara, Ltd.", note: 'said "hello"' },
    ];
    expect(toCsvString(rows)).toBe('name,note\r\n"O\'Hara, Ltd.","said ""hello"""');
  });

  it("uses the first row's keys as the header", () => {
    const rows: Array<{ b: number; a: number }> = [
      { b: 2, a: 1 },
      { b: 4, a: 3 },
    ];
    expect(toCsvString(rows)).toBe("b,a\r\n2,1\r\n4,3");
  });
});
