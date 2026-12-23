"use client";

import { useEffect } from "react";
import { config } from "@/lib/config";

export function PwaRegistration() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;
    const base = config.basePath || "";
    const swUrl = `${base}/sw.js`;
    const scope = `${base}/`;
    navigator.serviceWorker.register(swUrl, { scope }).catch(() => {
      // Registration failure must not break the dashboard.
    });
  }, []);

  return null;
}
