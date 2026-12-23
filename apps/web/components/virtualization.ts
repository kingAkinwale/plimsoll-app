"use client";

import { useCallback, useEffect, useRef, useState, type FocusEvent, type UIEvent } from "react";

export interface VirtualRange {
  start: number;
  end: number;
  top: number;
  bottom: number;
  total: number;
}

export function virtualRange(
  count: number,
  itemSize: number,
  scrollTop: number,
  viewportSize: number,
  overscan = 5,
): VirtualRange {
  const total = Math.max(0, count) * itemSize;
  const top = Math.min(Math.max(0, scrollTop), Math.max(0, total - Math.max(0, viewportSize)));
  const start = Math.min(Math.max(0, count), Math.max(0, Math.floor(top / itemSize) - overscan));
  const end = Math.min(
    Math.max(0, count),
    Math.ceil((top + Math.max(0, viewportSize)) / itemSize) + overscan,
  );
  return {
    start,
    end,
    top: start * itemSize,
    bottom: Math.max(0, total - end * itemSize),
    total,
  };
}

export function useVirtualWindow(count: number, itemSize: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportSize, setViewportSize] = useState(480);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const resize = () => setViewportSize(element.clientHeight);
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const onScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    setScrollTop(event.currentTarget.scrollTop);
  }, []);
  const onFocusCapture = useCallback(() => setFocused(true), []);
  const onBlurCapture = useCallback((event: FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
  }, []);

  const range = virtualRange(count, itemSize, scrollTop, viewportSize);
  return {
    ref,
    range: focused ? { ...range, start: 0, end: count, top: 0, bottom: 0 } : range,
    onScroll,
    onFocusCapture,
    onBlurCapture,
  };
}
