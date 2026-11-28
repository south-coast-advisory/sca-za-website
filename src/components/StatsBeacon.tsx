"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Counts page views and time on page for the site's own statistics (src/lib/stats.ts).
 * No cookies and nothing stored in the browser, except an opt-out: open any page with ?nostats
 * once and this browser is never counted (the office should do this); ?stats turns it back on.
 */
const OPT_OUT = "sca-nostats";

function send(body: Record<string, unknown>) {
  const data = JSON.stringify(body);
  try { if (navigator.sendBeacon?.("/api/stats", new Blob([data], { type: "application/json" }))) return; } catch { /* fall through */ }
  fetch("/api/stats", { method: "POST", body: data, headers: { "Content-Type": "application/json" }, keepalive: true }).catch(() => {});
}

function optedOut(): boolean {
  try {
    const q = new URLSearchParams(location.search);
    if (q.has("nostats")) localStorage.setItem(OPT_OUT, "1");
    if (q.has("stats")) localStorage.removeItem(OPT_OUT);
    return localStorage.getItem(OPT_OUT) === "1";
  } catch { return false; }
}

export function StatsBeacon() {
  const pathname = usePathname();
  const first = useRef(true);
  // React's development mode runs effects twice; one page is one view.
  const current = useRef<{ path: string; id: string } | null>(null);

  useEffect(() => {
    if (!pathname || /^\/(admin|api|site-info|book\/cancel)(\/|$)/.test(pathname)) return;
    if (navigator.webdriver || optedOut()) return;

    const sent = new Set<string>();
    const mark = (name: string) => { if (sent.has(name)) return; sent.add(name); send({ t: "mark", id: crypto.randomUUID(), path: name }); };

    let id: string;
    if (current.current?.path === pathname) id = current.current.id;
    else {
      id = crypto.randomUUID();
      current.current = { path: pathname, id };
      const utm = new URLSearchParams(location.search).get("utm_source");
      // Only the page the visitor landed on has an outside referrer.
      send({ t: "view", id, path: pathname, ref: first.current ? document.referrer : "", utm: first.current ? utm : null });
      first.current = false;
      // Steps reached by opening a page (src/lib/stats.ts STEPS).
      if (/^\/(xero\/)?pricing\/?$/.test(pathname)) mark("pricing");
      if (/^\/resources\/library\/[^/]+\/thanks\/?$/.test(pathname)) mark("guide");
    }

    // Seconds the page was actually on screen (a background tab does not count).
    let shown = 0, since = document.visibilityState === "visible" ? Date.now() : 0, lastSent = 0;
    const total = () => Math.round((shown + (since ? Date.now() - since : 0)) / 1000);
    const flush = () => { const s = total(); if (s > lastSent) { lastSent = s; send({ t: "time", id, s }); } };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") { if (since) shown += Date.now() - since; since = 0; flush(); }
      else since = Date.now();
    };
    // Steps reached by a click: a section marked data-stat-mark coming well into view, a click
    // to /book, and a tap on the phone, WhatsApp or email link.
    const io = "IntersectionObserver" in window ? new IntersectionObserver(entries => {
      for (const en of entries) if (en.isIntersecting) { mark((en.target as HTMLElement).dataset.statMark!); io?.unobserve(en.target); }
    }, { rootMargin: "0px 0px -40% 0px" }) : null;
    document.querySelectorAll<HTMLElement>("[data-stat-mark]").forEach(el => io?.observe(el));
    const onClick = (ev: MouseEvent) => {
      const href = (ev.target as Element | null)?.closest?.("a[href]")?.getAttribute("href") ?? "";
      if (/^\/book\/?(\?|#|$)/.test(href) && !/^\/book\/?$/.test(pathname)) mark("book");
      if (/^(tel:|mailto:|https:\/\/wa\.me\/|https:\/\/api\.whatsapp\.com\/)/.test(href)) mark("call");
    };
    document.addEventListener("click", onClick, true);

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flush);
    // Long reads are saved as they go, in case the browser is closed abruptly.
    const timer = window.setInterval(() => document.visibilityState === "visible" && flush(), 30_000);
    return () => {
      flush(); // moving to another page of the site
      io?.disconnect();
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flush);
      window.clearInterval(timer);
    };
  }, [pathname]);

  return null;
}
