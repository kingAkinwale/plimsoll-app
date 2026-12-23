import type { Metadata } from "next";
import { config } from "./config";
import { SITE_DESCRIPTION, SITE_TITLE, publicUrl } from "./site";

export function siteMetadata(): Metadata {
  const socialImage = {
    url: publicUrl("og.png"),
    width: 1200,
    height: 630,
    alt: SITE_TITLE,
  };
  const base = config.basePath || "";
  return {
    metadataBase: new URL(publicUrl("/")),
    title: { default: SITE_TITLE, template: "%s · Plimsoll" },
    description: SITE_DESCRIPTION,
    manifest: `${base}/manifest.webmanifest`,
    icons: {
      icon: [{ url: `${base}/icon.svg`, type: "image/svg+xml" }],
      apple: [{ url: `${base}/icon-192.png`, sizes: "192x192", type: "image/png" }],
    },
    openGraph: {
      type: "website",
      siteName: "Plimsoll",
      title: SITE_TITLE,
      description: SITE_DESCRIPTION,
      url: publicUrl("/"),
      locale: "en_GB",
      images: [socialImage],
    },
    twitter: {
      card: "summary_large_image",
      title: SITE_TITLE,
      description: SITE_DESCRIPTION,
      images: [socialImage.url],
    },
  };
}
