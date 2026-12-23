"use client";

import { useCallback, useEffect, useState } from "react";

const STORAGE_KEY = "plimsoll:cookie-consent";
const CONSENT_VERSION = 1;

export interface CookieConsent {
  necessary: boolean;
  analytics: boolean;
  version: number;
  updatedAt: number;
}

const DEFAULT_CONSENT: CookieConsent = {
  necessary: true,
  analytics: false,
  version: CONSENT_VERSION,
  updatedAt: 0,
};

/** Read stored consent, or null when none has been given. */
export function readCookieConsent(): CookieConsent | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CookieConsent>;
    if (
      typeof parsed.necessary !== "boolean" ||
      typeof parsed.analytics !== "boolean" ||
      parsed.version !== CONSENT_VERSION
    ) {
      return null;
    }
    return { ...DEFAULT_CONSENT, ...parsed };
  } catch {
    return null;
  }
}

/** Persist consent to localStorage. Returns false when storage is unavailable. */
export function writeCookieConsent(consent: CookieConsent): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(consent));
    return true;
  } catch {
    // Storage blocked (private mode, etc.): the site works without storing consent.
    return false;
  }
}

function hasConsented(): boolean {
  return readCookieConsent() !== null;
}

/**
 * Cookie consent banner shown at the bottom of the page until the visitor
 * chooses a consent level. Stored in `localStorage` (key `plimsoll:cookie-
 * consent`) so it does not reappear on every navigation.
 *
 * The site only sets essential cookies by default; analytics is opt-in. The
 * banner is keyboard accessible and announces itself to screen readers.
 */
export function CookieConsentBanner() {
  const [open, setOpen] = useState<boolean | null>(null);

  useEffect(() => {
    // Only client-side reads; guard against hydration mismatch by starting
    // closed and deciding after mount.
    setOpen(!hasConsented());
  }, []);

  const save = useCallback((analytics: boolean) => {
    const consent: CookieConsent = {
      necessary: true,
      analytics,
      version: CONSENT_VERSION,
      updatedAt: Date.now(),
    };
    if (writeCookieConsent(consent)) {
      setOpen(false);
    }
  }, []);

  if (open === false) return null;

  const acceptAll = () => save(true);
  const rejectOptional = () => save(false);

  return (
    <div
      className="cookie-banner"
      role="region"
      aria-labelledby="cookie-banner-heading"
      aria-describedby="cookie-banner-desc"
    >
      <div className="cookie-banner-wrap">
        <div>
          <h2 id="cookie-banner-heading" className="cookie-banner-heading">
            Cookies and similar technologies
          </h2>
          <p id="cookie-banner-desc" className="cookie-banner-desc">
            Plimsoll uses essential cookies to keep the site working and remember your settings.
            With your consent, we may also use analytics cookies to understand how the site is used
            and improve it. You can accept all cookies or reject optional ones below; essential
            cookies cannot be disabled.
          </p>
        </div>
        <div className="cookie-banner-actions">
          <button
            type="button"
            className="secondary"
            onClick={rejectOptional}
            aria-label="Reject optional cookies"
          >
            Reject optional
          </button>
          <button type="button" className="button" onClick={acceptAll}>
            Accept all
          </button>
        </div>
      </div>
    </div>
  );
}
