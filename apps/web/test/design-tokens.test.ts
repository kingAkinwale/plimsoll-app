import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const css = readFileSync(fileURLToPath(new URL("../app/globals.css", import.meta.url)), "utf8");

const COLOR_TOKENS = [
  "--paper",
  "--surface",
  "--ink",
  "--ink-2",
  "--ink-3",
  "--line",
  "--brand",
  "--mark",
  "--ok",
  "--ok-bg",
  "--warn",
  "--warn-bg",
  "--bad",
  "--bad-bg",
  "--muted-bg",
  "--sea",
  "--sea-bg",
  "--on-accent",
  "--bar-restricted",
  "--bar-pools",
  "--code-bg",
  "--code-ink",
  "--print-bg",
  "--print-ink",
  "--print-border",
];

const SPACING_TOKENS = [
  "--space-0",
  "--space-1",
  "--space-2",
  "--space-3",
  "--space-4",
  "--space-5",
  "--space-6",
  "--space-7",
  "--space-8",
  "--space-9",
  "--space-10",
];

const TYPOGRAPHY_TOKENS = [
  "--font-sans",
  "--font-mono",
  "--text-xs",
  "--text-sm",
  "--text-base",
  "--text-lg",
  "--text-xl",
  "--text-2xl",
  "--text-3xl",
  "--text-4xl",
  "--text-h3",
  "--text-display",
  "--leading-tight",
  "--leading-normal",
  "--leading-relaxed",
  "--weight-normal",
  "--weight-medium",
  "--weight-semibold",
  "--weight-bold",
  "--weight-extrabold",
  "--tracking-tight",
  "--tracking-wide",
  "--tracking-wider",
];

const DARK_COLOR_TOKENS = [
  "--paper",
  "--surface",
  "--ink",
  "--ink-2",
  "--ink-3",
  "--line",
  "--brand",
  "--mark",
  "--ok",
  "--ok-bg",
  "--warn",
  "--warn-bg",
  "--bad",
  "--bad-bg",
  "--muted-bg",
  "--sea",
  "--sea-bg",
  "--bar-pools",
  "--code-ink",
];

function rootBlock(): string {
  const match = css.match(/:root\s*\{([\s\S]*?)\n\}/);
  return match?.[1] ?? "";
}

function darkBlocks(): string[] {
  return [
    ...css.matchAll(
      /:root(?:\[data-theme="dark"\],\s*:root\.dark|\[data-theme="dark"\])\s*\{([\s\S]*?)\n\}/g,
    ),
  ].map((match) => match[1] ?? "");
}

describe("design system tokens", () => {
  it("exports every colour token on :root", () => {
    const root = rootBlock();
    for (const token of COLOR_TOKENS) {
      expect(root, `missing ${token}`).toContain(`${token}:`);
    }
  });

  it("exports the spacing scale on :root", () => {
    const root = rootBlock();
    for (const token of SPACING_TOKENS) {
      expect(root, `missing ${token}`).toContain(`${token}:`);
    }
  });

  it("exports the typography scale on :root", () => {
    const root = rootBlock();
    for (const token of TYPOGRAPHY_TOKENS) {
      expect(root, `missing ${token}`).toContain(`${token}:`);
    }
  });

  it("overrides the theme colours in dark mode", () => {
    const blocks = darkBlocks();
    expect(blocks.length).toBeGreaterThan(0);
    for (const block of blocks) {
      for (const token of DARK_COLOR_TOKENS) {
        expect(block, `dark mode missing ${token}`).toContain(`${token}:`);
      }
    }
  });

  it("uses the tokens in the stylesheet", () => {
    for (const usage of [
      "var(--font-sans)",
      "var(--text-base)",
      "var(--leading-normal)",
      "var(--space-4)",
      "var(--on-accent)",
      "var(--bar-restricted)",
      "var(--bar-pools)",
      "var(--code-bg)",
      "var(--code-ink)",
      "var(--print-bg)",
      "var(--print-ink)",
      "var(--print-border)",
    ]) {
      expect(css, `unused ${usage}`).toContain(usage);
    }
  });

  it("has balanced braces and no merge conflict markers", () => {
    expect((css.match(/\{/g) ?? []).length).toBe((css.match(/\}/g) ?? []).length);
    expect(css).not.toMatch(/^(<<<<<<<|=======|>>>>>>>)/m);
  });
});
