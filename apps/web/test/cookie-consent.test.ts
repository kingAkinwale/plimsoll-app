import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  readCookieConsent,
  writeCookieConsent,
  type CookieConsent,
} from "../components/CookieConsentBanner";

function makeStorage(): Storage {
  const store: Record<string, string> = {};
  return {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => {
      store[k] = v;
    },
    removeItem: (k: string) => {
      delete store[k];
    },
    clear: () => {
      for (const k of Object.keys(store)) delete store[k];
    },
    get length() {
      return Object.keys(store).length;
    },
    key: (i: number) => Object.keys(store)[i] ?? null,
  };
}

beforeEach(() => {
  const store = makeStorage();
  Object.defineProperty(globalThis, "window", {
    value: { localStorage: store },
    writable: true,
    configurable: true,
  });
});

afterEach(() => {
  Object.defineProperty(globalThis, "window", {
    value: undefined,
    writable: true,
    configurable: true,
  });
});

describe("readCookieConsent", () => {
  it("returns null when nothing is stored", () => {
    expect(readCookieConsent()).toBeNull();
  });

  it("returns null outside the browser", () => {
    Object.defineProperty(globalThis, "window", {
      value: undefined,
      writable: true,
      configurable: true,
    });
    expect(readCookieConsent()).toBeNull();
  });

  it("round-trips a valid consent object", () => {
    const consent: CookieConsent = {
      necessary: true,
      analytics: true,
      version: 1,
      updatedAt: 1_700_000_000,
    };
    expect(writeCookieConsent(consent)).toBe(true);
    expect(readCookieConsent()).toEqual(consent);
  });

  it("rejects a consent with the wrong version", () => {
    const store = (globalThis.window as { localStorage: Storage }).localStorage;
    store.setItem(
      "plimsoll:cookie-consent",
      JSON.stringify({ necessary: true, analytics: false, version: 99, updatedAt: 1 }),
    );
    expect(readCookieConsent()).toBeNull();
  });

  it("rejects malformed JSON", () => {
    const store = (globalThis.window as { localStorage: Storage }).localStorage;
    store.setItem("plimsoll:cookie-consent", "{not json");
    expect(readCookieConsent()).toBeNull();
  });

  it("returns false when storage write fails", () => {
    const store = new Proxy({} as Storage, {
      get() {
        throw new Error("storage unavailable");
      },
    });
    Object.defineProperty(globalThis, "window", {
      value: { localStorage: store },
      writable: true,
      configurable: true,
    });
    expect(
      writeCookieConsent({ necessary: true, analytics: false, version: 1, updatedAt: 1 }),
    ).toBe(false);
  });
});
