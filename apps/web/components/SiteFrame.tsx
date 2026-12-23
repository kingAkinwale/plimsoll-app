"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { CookieConsentBanner } from "./CookieConsentBanner";
import { BackToTop } from "./BackToTop";
import { Footer, Header } from "./SiteChrome";
import { PwaRegistration } from "./PwaRegistration";

export function SiteFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const embedded = pathname === "/widget" || pathname === "/widget/";

  return (
    <>
      {!embedded ? (
        <>
          <a href="#main-content" className="skip-link">
            Skip to main content
          </a>
          <Header />
        </>
      ) : null}
      <main id="main-content" className={embedded ? "widget-main" : undefined} tabIndex={-1}>
        <div key={pathname} className={embedded ? "widget-wrap" : "wrap page-transition"}>
          {children}
        </div>
      </main>
      {!embedded ? <Footer /> : null}
      {!embedded ? <CookieConsentBanner /> : null}
      {!embedded ? <BackToTop /> : null}
      {!embedded ? <PwaRegistration /> : null}
    </>
  );
}
