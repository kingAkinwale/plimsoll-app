import { describe, it, expect } from "vitest";
import { formatTxHash, formatTxTime } from "@/lib/tx-history";

describe("tx-history utilities", () => {
  describe("formatTxHash", () => {
    it("returns short hashes unchanged", () => {
      expect(formatTxHash("ABCD1234")).toBe("ABCD1234");
    });

    it("truncates long hashes with ellipsis", () => {
      // 48-character hash: first 8 + 32 middle + last 8
      const hash = "ABCD1234EFGH5678IJKL9012MNOP3456QRST7890";
      // First 8 + ... + last 8 = ABCD1234...QRST7890
      expect(formatTxHash(hash)).toBe("ABCD1234…QRST7890");
    });

    it("handles 64-character hashes", () => {
      // 64-character hash
      const hash = "ABCD1234EFGH5678IJKL9012MNOP3456QRST7890UVWXYZ1234567890ABCD";
      // First 8 + ... + last 8 = ABCD1234...7890ABCD
      expect(formatTxHash(hash)).toBe("ABCD1234…7890ABCD");
    });
  });

  describe("formatTxTime", () => {
    it("returns 'just now' for very recent timestamps", () => {
      const now = new Date();
      const recent = new Date(now.getTime() - 30000); // 30 seconds ago
      expect(formatTxTime(recent.toISOString())).toBe("just now");
    });

    it("returns minutes ago for recent timestamps", () => {
      const now = new Date();
      const recent = new Date(now.getTime() - 5 * 60 * 1000); // 5 minutes ago
      expect(formatTxTime(recent.toISOString())).toMatch(/^\d+m ago$/);
    });

    it("returns hours ago for timestamps within the last day", () => {
      const now = new Date();
      const recent = new Date(now.getTime() - 3 * 60 * 60 * 1000); // 3 hours ago
      expect(formatTxTime(recent.toISOString())).toMatch(/^\d+h ago$/);
    });

    it("returns days ago for timestamps within the last week", () => {
      const now = new Date();
      const recent = new Date(now.getTime() - 4 * 24 * 60 * 60 * 1000); // 4 days ago
      expect(formatTxTime(recent.toISOString())).toMatch(/^\d+d ago$/);
    });

    it("returns a formatted date for older timestamps", () => {
      const old = new Date("2024-01-15T12:00:00Z");
      const result = formatTxTime(old.toISOString());
      expect(result).toMatch(/[A-Z][a-z]{2}/); // Month abbreviation
    });

    it("returns '—' for invalid timestamps", () => {
      expect(formatTxTime("not-a-date")).toBe("—");
      expect(formatTxTime("")).toBe("—");
    });
  });
});
