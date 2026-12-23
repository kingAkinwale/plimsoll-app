import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Tier, tierLabel } from "@plimsoll/sdk";
import { TierLegend, TierPill, tierExplanation } from "../components/ui";

const TIERS = [Tier.AuditorSigned, Tier.IssuerSigned, Tier.Transcribed];

/** Static markup escapes apostrophes, so compare against escaped copy. */
const escapeHtml = (text: string) => text.replace(/'/g, "&#x27;");

describe("tierExplanation", () => {
  it("gives plain-language text for every tier", () => {
    for (const tier of TIERS) {
      expect(tierExplanation(tier)).toContain(tierLabel(tier));
      expect(tierExplanation(tier).length).toBeGreaterThan(40);
    }
  });

  it("says auditor-signed is strongest and transcribed is the weakest", () => {
    expect(tierExplanation(Tier.AuditorSigned)).toMatch(/strongest/i);
    expect(tierExplanation(Tier.Transcribed)).toMatch(/starting point|weakest/i);
  });

  it("falls back when the tier is unknown", () => {
    expect(tierExplanation(99 as Tier)).toMatch(/unknown/i);
  });
});

describe("TierPill", () => {
  it("uses the tier explanation as its accessible label", () => {
    const html = renderToStaticMarkup(createElement(TierPill, { tier: Tier.AuditorSigned }));
    expect(html).toContain(tierExplanation(Tier.AuditorSigned));
    expect(html).toContain('aria-label="Tier 3 — Auditor-signed');
    expect(html).toContain("Auditor-signed");
  });
});

describe("TierLegend", () => {
  it("lists every tier with its label and explanation", () => {
    const html = renderToStaticMarkup(createElement(TierLegend));
    for (const tier of TIERS) {
      expect(html).toContain(tierLabel(tier));
      expect(html).toContain(escapeHtml(tierExplanation(tier)));
    }
    expect(html).toContain('aria-labelledby="tier-legend-heading"');
    expect(html).toContain("What the tiers mean");
    expect(html).toContain('href="/integrate"');
  });
});
