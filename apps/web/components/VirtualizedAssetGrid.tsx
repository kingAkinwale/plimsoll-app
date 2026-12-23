"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type UIEvent,
  type FocusEvent,
} from "react";

const MIN_CARD_WIDTH = 300;
const COLUMN_GAP = 16;
const ROW_SIZE = 320;
const ROW_OVERSCAN = 3;

export function VirtualizedAssetGrid({
  count,
  label,
  instructionsId,
  renderItem,
}: {
  count: number;
  label: string;
  instructionsId?: string;
  renderItem: (index: number) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(480);
  const [focused, setFocused] = useState(false);
  const columns = Math.max(1, Math.floor((width + COLUMN_GAP) / (MIN_CARD_WIDTH + COLUMN_GAP)));
  const rows = Math.ceil(count / columns);
  const top = Math.min(scrollTop, Math.max(0, rows * ROW_SIZE - viewportHeight));
  const start = focused
    ? 0
    : Math.min(rows, Math.max(0, Math.floor(top / ROW_SIZE) - ROW_OVERSCAN));
  const end = focused
    ? rows
    : Math.max(start, Math.min(rows, Math.ceil((top + viewportHeight) / ROW_SIZE) + ROW_OVERSCAN));

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const resize = () => {
      setWidth(element.clientWidth);
      setViewportHeight(element.clientHeight);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const onScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    setScrollTop(event.currentTarget.scrollTop);
  }, []);

  return (
    <div
      ref={ref}
      className="virtualized-scroll virtualized-assets"
      role="list"
      aria-label={label}
      aria-describedby={instructionsId}
      onScroll={onScroll}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event: FocusEvent<HTMLDivElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      <div className="virtualized-asset-space" style={{ height: rows * ROW_SIZE }}>
        {Array.from({ length: end - start }, (_, offset) => {
          const row = start + offset;
          return (
            <div
              key={row}
              className="virtualized-asset-row"
              role="presentation"
              style={{
                top: row * ROW_SIZE,
                gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              }}
            >
              {Array.from({ length: Math.min(columns, count - row * columns) }, (_, column) => {
                const index = row * columns + column;
                return (
                  <div
                    key={index}
                    className="virtualized-asset-cell"
                    role="listitem"
                    aria-posinset={index + 1}
                    aria-setsize={count}
                  >
                    {renderItem(index)}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
