"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { addWatch, isWatching, removeWatch } from "@/lib/watchlist";

interface QuickActionsMenuProps {
  /** Stellar Asset Contract address of the asset. */
  sac: string;
  /** Asset code, used in labels and when adding to the watchlist. */
  code: string;
  /** Inline style applied to the wrapper (e.g. `marginLeft: "auto"`). */
  style?: React.CSSProperties;
}

/**
 * A kebab-menu trigger on an asset card that surfaces the most common actions
 * without opening the asset page: report a reserve, dispute a report, and
 * watch/unwatch the asset. The menu is keyboard accessible (Escape closes,
 * Enter/Space activates) and closes when clicking outside.
 */
export function QuickActionsMenu({ sac, code, style }: QuickActionsMenuProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [watching, setWatching] = useState(() => isWatching(sac));
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const handleReport = useCallback(() => {
    setOpen(false);
    void router.push(`/report/?sac=${encodeURIComponent(sac)}`);
  }, [router, sac]);

  const handleDispute = useCallback(() => {
    setOpen(false);
    void router.push(`/asset/?sac=${encodeURIComponent(sac)}`);
  }, [router, sac]);

  const toggleWatch = useCallback(() => {
    setOpen(false);
    if (watching) {
      removeWatch(sac);
      setWatching(false);
    } else {
      addWatch({ sac, code, thresholdBps: 10_000 });
      setWatching(true);
    }
  }, [watching, sac, code]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!open) return;
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onClick = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (buttonRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  return (
    <div
      className="quick-actions-wrap"
      style={{ position: "relative", display: "inline-flex", ...style }}
      // Prevent clicks on the trigger or menu items from also following the
      // asset card link this menu lives inside.
      onClick={(event) => event.stopPropagation()}
    >
      <button
        ref={buttonRef}
        type="button"
        className="quick-actions-trigger"
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={`Quick actions for ${code}`}
        onClick={(event) => {
          event.stopPropagation();
          setOpen((o) => !o);
        }}
      >
        ⋮<span className="sr-only">Quick actions</span>
      </button>
      {open ? (
        <div
          ref={menuRef}
          className="quick-actions-menu"
          role="menu"
          style={{ position: "absolute" }}
        >
          <button
            type="button"
            role="menuitem"
            className="quick-actions-item"
            onClick={handleReport}
          >
            Report a reserve
          </button>
          <button
            type="button"
            role="menuitem"
            className="quick-actions-item"
            onClick={handleDispute}
          >
            Dispute a report
          </button>
          <button
            type="button"
            role="menuitem"
            className="quick-actions-item"
            onClick={toggleWatch}
            aria-pressed={watching}
          >
            {watching ? "Unwatch" : "Watch"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
