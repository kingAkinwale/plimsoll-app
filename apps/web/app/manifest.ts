import type { MetadataRoute } from "next";
import { config } from "@/lib/config";

export const dynamic = "force-static";

export default function manifest(): MetadataRoute.Manifest {
  const base = config.basePath || "";
  return {
    name: "Plimsoll",
    short_name: "Plimsoll",
    description:
      "Reserve coverage for Stellar-issued assets. Check whether a stablecoin is backed before you take it.",
    start_url: `${base}/`,
    scope: `${base}/`,
    display: "standalone",
    background_color: "#f5f3ee",
    theme_color: "#0f1d2b",
    icons: [
      {
        src: `${base}/icon-192.png`,
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: `${base}/icon-512.png`,
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: `${base}/icon.svg`,
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any",
      },
    ],
  };
}
