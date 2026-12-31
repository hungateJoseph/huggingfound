// What a visitor meets, in each browser and on a phone: pages that load in
// good time, with nothing sticking out, covered, unreadable or broken, and
// the handful of things people come to do still working when clicked.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { chromium, firefox, webkit, devices } from "playwright";
import { BUDGETS, SPENDS, grade } from "./budgets.mjs";

// Safari's engine. On a Mac too old for the build this Playwright wants,
// an older Playwright kept beside the reports drives the build that Mac
// can run (tools/daily/README.md says how to put one there).
export function safariEngine(out = path.join(os.homedir(), "HuggingFound-tests")) {
  const older = path.join(out, "safari-engine", "node_modules", "playwright-core");
  if (!fs.existsSync(older)) return webkit;
  return createRequire(import.meta.url)(older).webkit;
}
const within = (ms, promise, what) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error(what), { cannotRun: true })), ms))]);

export const PROFILES = [
  { name: "Chrome, desktop", id: "chrome", engine: chromium, options: { viewport: { width: 1366, height: 768 } } },
  { name: "Firefox, desktop", id: "firefox", engine: firefox, options: { viewport: { width: 1366, height: 768 } } },
  { name: "Safari, desktop", id: "safari", engine: "safari", options: { viewport: { width: 1440, height: 900 } } },
  { name: "Safari, iPhone 15", id: "iphone", engine: "safari", options: devices["iPhone 15"], touch: true },
  { name: "Chrome, Pixel 7", id: "pixel", engine: chromium, options: devices["Pixel 7"], touch: true },
];

export const PAGES = ["/", "/how", "/about", "/privacy", "/demo"];
// Pages whose look only changes when someone changes it: compared with yesterday's picture.
const STILL_PAGES = ["/how", "/about", "/privacy"];

// Timings the browser keeps to itself unless asked before the page starts.
const WATCH_PAINT = () => {
  window.__hf = { lcp: null, cls: 0 };
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) window.__hf.lcp = e.startTime;
    }).observe({ type: "largest-contentful-paint", buffered: true });
  } catch {
    // not in this browser
  }
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (!e.hadRecentInput) window.__hf.cls += e.value;
    }).observe({ type: "layout-shift", buffered: true });
  } catch {
    // not in this browser
  }
};

// Run in the page: what is out of place.
const LAYOUT = (touch) => {
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  const label = (el) => {
    const id = el.id ? `#${el.id}` : "";
    const cls = !id && el.classList.length ? `.${[...el.classList].slice(0, 2).join(".")}` : "";
    const text = (el.innerText || el.value || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "").replace(/\s+/g, " ").trim().slice(0, 40);
    return `${el.tagName.toLowerCase()}${id}${cls}${text ? ` "${text}"` : ""}`;
  };
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    // What a closed fold holds is not on show, whatever size the browser gives it.
    const fold = el.closest("details:not([open])");
    if (fold && !el.closest("summary")) return false;
    if (el.checkVisibility && !el.checkVisibility({ contentVisibilityAuto: true })) return false;
    for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.display === "none" || s.visibility === "hidden" || Number(s.opacity) < 0.05) return false;
    }
    return true;
  };
  const scrolls = (el) => {
    for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (/(auto|scroll|hidden|clip)/.test(s.overflowX)) return true;
    }
    return false;
  };
  const out = { overflow: Math.max(0, document.documentElement.scrollWidth - vw), stickingOut: [], clipped: [], covered: [], brokenImages: [], smallTargets: [], tinyText: [], zoomInputs: [], noViewport: !document.querySelector('meta[name="viewport"]') };
  const all = [...document.body.querySelectorAll("*")].filter(shown);
  for (const el of all) {
    const r = el.getBoundingClientRect();
    if (r.right > vw + 2 && r.left < vw && r.width <= vw * 3 && !scrolls(el) && getComputedStyle(el).position !== "fixed") {
      // The picture taken of a failure is of the first thing found wrong.
      if (!out.stickingOut.length) el.setAttribute("data-daily-look", "");
      out.stickingOut.push(`${label(el)} runs ${Math.round(r.right - vw)}px past the right edge`);
    }
  }
  // Words cut off inside their own box.
  for (const el of all.filter((e) => e.matches("button, a, h1, h2, h3, label, summary, .chip, th, td"))) {
    const s = getComputedStyle(el);
    if (!/(hidden|clip)/.test(s.overflowX) || s.textOverflow === "ellipsis") continue;
    if (el.scrollWidth > el.clientWidth + 2 && el.innerText.trim()) out.clipped.push(`${label(el)}: its words are ${el.scrollWidth - el.clientWidth}px wider than its box`);
  }
  // A control with something else lying over its middle.
  const controls = all.filter((e) => e.matches("button, a[href], input:not([type=hidden]), select, textarea, [role=button], summary"));
  for (const el of controls) {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x > vw || y > vh) continue;
    const top = document.elementFromPoint(x, y);
    if (!top || el.contains(top) || top.contains(el)) continue;
    const lab = top.closest("label");
    if (lab && (lab.contains(el) || lab.htmlFor === el.id)) continue;
    // A file input is hidden behind its own button on purpose.
    if (el.matches("input[type=file], input[type=radio], input[type=checkbox]")) continue;
    out.covered.push(`${label(el)} is covered by ${label(top)}`);
  }
  for (const img of document.images) if (img.complete && img.naturalWidth === 0 && shown(img)) out.brokenImages.push(img.getAttribute("src") || label(img));
  // A tick box and the words that go with it belong on one line.
  for (const lab of all.filter((e) => e.matches("label"))) {
    const box = lab.querySelector("input[type=checkbox], input[type=radio]");
    if (!box || !shown(box)) continue;
    const range = document.createRange();
    const words = [...lab.childNodes].filter((n) => n !== box && n.textContent.trim());
    if (!words.length) continue;
    range.setStartBefore(words[0]);
    range.setEndAfter(words[0]);
    const first = range.getClientRects()[0];
    const b = box.getBoundingClientRect();
    if (first && (b.bottom <= first.top + 2 || b.top >= first.bottom - 2)) out.stickingOut.push(`the tick box of ${label(lab)} sits ${b.bottom <= first.top + 2 ? "above" : "below"} its words, not beside them`);
  }
  if (touch) {
    for (const el of controls) {
      const r = el.getBoundingClientRect();
      // A link in a line of words is let off by the standard.
      if (el.matches("a") && getComputedStyle(el).display === "inline" && el.closest("p, li, small, span, td")) continue;
      if (el.matches("input[type=radio], input[type=checkbox]") && el.closest("label")) continue;
      if (r.width < 24 || r.height < 24) out.smallTargets.push(`${label(el)} is ${Math.round(r.width)} by ${Math.round(r.height)}px`);
    }
    for (const el of all) {
      if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 3)) continue;
      const px = parseFloat(getComputedStyle(el).fontSize);
      if (px < 11) out.tinyText.push(`${label(el)} is set at ${px}px`);
    }
    for (const el of controls.filter((e) => e.matches("input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]), textarea, select"))) {
      const px = parseFloat(getComputedStyle(el).fontSize);
      if (px < 16) out.zoomInputs.push(`${label(el)} is set at ${px}px`);
    }
  }
  return out;
};

// Run in the page: what a screen reader, a keyboard or weak eyes would trip on.
const ACCESS = () => {
  const out = { lang: document.documentElement.lang, title: document.title.trim(), h1: document.querySelectorAll("h1").length, noAlt: [], unnamed: [], duplicateIds: [], faint: [] };
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    // What a closed fold holds is not on show, whatever size the browser gives it.
    const fold = el.closest("details:not([open])");
    if (fold && !el.closest("summary")) return false;
    if (el.checkVisibility && !el.checkVisibility({ contentVisibilityAuto: true })) return false;
    for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.display === "none" || s.visibility === "hidden" || Number(s.opacity) < 0.05) return false;
    }
    return true;
  };
  const label = (el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : el.classList.length ? `.${el.classList[0]}` : ""}`;
  for (const img of document.images) if (!img.hasAttribute("alt") && shown(img)) out.noAlt.push(img.getAttribute("src")?.slice(0, 60) || "img");
  for (const el of document.querySelectorAll("button, a[href], input:not([type=hidden]), select, textarea")) {
    if (!shown(el)) continue;
    const named = (el.innerText || "").trim() || el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("alt") || (el.labels && el.labels.length ? "x" : "") || el.getAttribute("placeholder") || el.getAttribute("aria-labelledby") || el.querySelector("img[alt]:not([alt=''])") || (el.matches("input[type=submit], input[type=button]") && el.value);
    if (!named) out.unnamed.push(label(el));
  }
  const seen = new Set();
  for (const el of document.querySelectorAll("[id]")) {
    if (seen.has(el.id)) out.duplicateIds.push(el.id);
    seen.add(el.id);
  }
  // Words too faint against what is behind them.
  const rgb = (s) => {
    const m = /rgba?\(([^)]+)\)/.exec(s);
    if (!m) return null;
    const [r, g, b, a = 1] = m[1].split(/[,/ ]+/).filter(Boolean).map(Number);
    return { r, g, b, a };
  };
  const lum = ({ r, g, b }) => {
    const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const told = new Set();
  let looked = 0;
  for (const el of document.body.querySelectorAll("*")) {
    if (looked > 500) break;
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 2) || !shown(el)) continue;
    looked++;
    const s = getComputedStyle(el);
    const fg = rgb(s.color);
    if (!fg || fg.a < 0.9) continue;
    let bg = null;
    let picture = false;
    for (let e = el; e; e = e.parentElement) {
      const es = getComputedStyle(e);
      if (es.backgroundImage !== "none") picture = true;
      const c = rgb(es.backgroundColor);
      if (c && c.a >= 0.9) {
        bg = c;
        break;
      }
      if (c && c.a > 0.05) picture = true;
    }
    if (picture) continue;
    bg ??= { r: 255, g: 255, b: 255 };
    const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a);
    const ratio = (hi + 0.05) / (lo + 0.05);
    const big = parseFloat(s.fontSize) >= 24 || (parseFloat(s.fontSize) >= 18.66 && Number(s.fontWeight) >= 700);
    if (ratio < (big ? 3 : 4.5)) {
      const key = `${s.color}|${bg.r},${bg.g},${bg.b}`;
      if (told.has(key)) continue;
      told.add(key);
      out.faint.push(`${label(el)} "${el.innerText.trim().slice(0, 30)}" at ${ratio.toFixed(1)} to 1`);
    }
  }
  return out;
};

const short = (list, n = 4) => (list.length > n ? `${list.slice(0, n).join("; ")}; and ${list.length - n} more` : list.join("; "));

// One browser, every page and the journeys in it.
export async function checkProfile(profile, { site, dir, note, metrics, account = null, signedInHere = false, pause = 400, out }) {
  const engine = profile.engine === "safari" ? safariEngine(out) : profile.engine;
  const browser = await engine.launch();
  const { defaultBrowserType, ...options } = profile.options;
  let context, page;
  try {
    context = await within(20000, browser.newContext(options), `${profile.name.split(",")[0]}'s engine did not start a window on this computer`);
    await context.addInitScript(WATCH_PAINT);
    page = await within(20000, context.newPage(), `${profile.name.split(",")[0]}'s engine did not open a page on this computer`);
  } catch (err) {
    await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]).catch(() => {});
    throw err;
  }
  const origin = new URL(site).origin;
  // The checks spend nothing, and not by care alone: a request that would
  // rent a machine, download onto one, start a test Claude marks or take a
  // payment is answered here and never reaches the site. One that tries
  // is a failure of the check that sent it.
  const spends = [];
  await context.route("**/api/**", (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    if (req.method() !== "POST" || !SPENDS.test(p)) return route.continue();
    spends.push(p);
    return route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "The daily checks spend nothing: this request was stopped before it left the browser." }) });
  });
  let requests = 0;
  const trouble = { console: [], failed: [] };
  page.on("request", (r) => r.url().startsWith(origin) && requests++);
  page.on("console", (m) => m.type() === "error" && trouble.console.push(m.text().slice(0, 200)));
  page.on("pageerror", (e) => trouble.console.push(String(e.message).slice(0, 200)));
  page.on("response", (r) => r.url().startsWith(origin) && r.status() >= 400 && trouble.failed.push(`${r.status()} ${new URL(r.url()).pathname}`));
  page.on("requestfailed", (r) => r.url().startsWith(origin) && !/aborted|cancel/i.test(r.failure()?.errorText ?? "") && trouble.failed.push(`${r.failure()?.errorText} ${new URL(r.url()).pathname}`));
  const say = (level, check, detail, where = "") => note({ suite: "pages", level, check, profile: profile.name, where: `${profile.name}${where ? `, ${where}` : ""}`, detail });
  const shot = async (name) => {
    const file = `${profile.id}-${name.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "home"}.png`;
    await page.evaluate(() => document.querySelector("[data-daily-look]")?.scrollIntoView({ block: "center" })).catch(() => {});
    await page.screenshot({ path: path.join(dir, file) }).catch(() => {});
    return file;
  };
  const press = (selector) => (profile.touch ? page.tap(selector) : page.click(selector));
  const links = new Set();

  try {
    for (const p of PAGES) {
      trouble.console.length = 0;
      trouble.failed.length = 0;
      let res;
      try {
        res = await page.goto(site + p, { waitUntil: "load", timeout: 30000 });
      } catch (err) {
        say("fail", "page loads", `${p} did not load in 30 seconds (${String(err.message).split("\n")[0]})`, p);
        continue;
      }
      if (!res || res.status() !== 200) {
        say("fail", "page loads", `${p} answered ${res?.status() ?? "nothing"}`, p);
        continue;
      }
      await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => {});
      await page.waitForTimeout(600);
      const timing = await page.evaluate(() => {
        const nav = performance.getEntriesByType("navigation")[0];
        const res = performance.getEntriesByType("resource");
        return { firstByte: nav?.responseStart ?? null, ready: nav?.domContentLoadedEventEnd ?? null, load: nav?.loadEventEnd ?? null, kb: Math.round((res.reduce((a, r) => a + (r.transferSize || 0), 0) + (nav?.transferSize || 0)) / 1024), requests: res.length + 1, lcp: window.__hf?.lcp ?? null, cls: window.__hf?.cls ?? null };
      });
      metrics.push({ profile: profile.name, page: p, ...timing });
      const slow = [];
      const worst = (level) => (level === "fail" || slow.level === "fail" ? "fail" : "warn");
      for (const [key, value, unit, what] of [["firstByte", timing.firstByte, "ms", "the first byte came after"], ["load", timing.load, "ms", "the page finished loading after"], ["largestPaint", timing.lcp, "ms", "the largest thing on screen was painted after"], ["shift", timing.cls, "", "the layout shifted by a score of"], ["pageWeightKb", timing.kb, " KB", "the page weighs"]]) {
        if (value == null) continue;
        const g = grade(value, BUDGETS[key]);
        if (g === "ok") continue;
        slow.level = worst(g);
        slow.push(`${what} ${key === "shift" ? value.toFixed(2) : Math.round(value)}${unit} (budget ${BUDGETS[key][0]}${unit})`);
      }
      if (slow.length) say(slow.level, "loads in good time", `${p}: ${slow.join("; ")}`, p);
      else say("ok", "loads in good time", `${p}: ${Math.round(timing.load ?? 0)} ms`, p);

      const layout = await page.evaluate(LAYOUT, Boolean(profile.touch));
      const bad = [];
      if (layout.overflow > 2) bad.push(`the page scrolls sideways by ${layout.overflow}px`);
      if (layout.stickingOut.length) bad.push(short(layout.stickingOut, 3));
      if (layout.clipped.length) bad.push(short(layout.clipped, 3));
      if (layout.covered.length) bad.push(short(layout.covered, 3));
      if (layout.brokenImages.length) bad.push(`pictures that did not load: ${short(layout.brokenImages)}`);
      if (layout.noViewport) bad.push("no viewport meta tag, so a phone shows the desktop page shrunk");
      if (bad.length) say("fail", "nothing out of place", `${p}: ${bad.join(". ")}. Picture: ${await shot(`layout-${p}`)}`, p);
      else say("ok", "nothing out of place", p, p);
      if (profile.touch) {
        const hard = [];
        if (layout.smallTargets.length) hard.push(`too small to tap (under 24px): ${short(layout.smallTargets)}`);
        if (layout.tinyText.length) hard.push(`words too small to read: ${short(layout.tinyText)}`);
        if (layout.zoomInputs.length && /iPhone/.test(profile.name)) hard.push(`fields under 16px, which an iPhone zooms into when tapped: ${short(layout.zoomInputs)}`);
        if (hard.length) say("warn", "comfortable on a phone", `${p}: ${hard.join(". ")}`, p);
        else say("ok", "comfortable on a phone", p, p);
      }

      const access = await page.evaluate(ACCESS);
      const lacks = [];
      if (!access.lang) lacks.push("the page does not say what language it is in");
      if (!access.title) lacks.push("no title");
      if (access.h1 !== 1) lacks.push(`${access.h1} main headings (one is expected)`);
      if (access.noAlt.length) lacks.push(`pictures with no description: ${short(access.noAlt)}`);
      if (access.unnamed.length) lacks.push(`controls with no name for a screen reader: ${short(access.unnamed)}`);
      if (access.duplicateIds.length) lacks.push(`ids used twice: ${short(access.duplicateIds)}`);
      if (access.faint.length) lacks.push(`words too faint against their background: ${short(access.faint, 3)}`);
      if (lacks.length) say("warn", "readable by everyone", `${p}: ${lacks.join(". ")}`, p);
      else say("ok", "readable by everyone", p, p);

      if (trouble.console.length) say("fail", "no errors in the console", `${p}: ${short([...new Set(trouble.console)], 3)}`, p);
      if (trouble.failed.length) say("fail", "nothing fails to load", `${p}: ${short([...new Set(trouble.failed)], 4)}`, p);
      if (!trouble.console.length && !trouble.failed.length) say("ok", "no errors while loading", p, p);

      if (profile.id === "chrome") {
        for (const href of await page.evaluate(() => [...document.querySelectorAll("a[href]")].map((a) => a.href))) if (/^https?:/.test(href)) links.add(href.split("#")[0]);
      }
      if (STILL_PAGES.includes(p)) await page.screenshot({ path: path.join(dir, "pictures", `${profile.id}${p.replace(/[^a-z0-9]+/gi, "-")}.png`), fullPage: true }).catch(() => {});
      await page.waitForTimeout(pause);
    }

    // ---- what people come to do ------------------------------------------------
    let failedStep = false;
    const step = async (name, run) => {
      trouble.console.length = 0;
      trouble.failed.length = 0;
      try {
        const took = await run();
        if (trouble.console.length) say("fail", name, `worked, with errors in the console: ${short([...new Set(trouble.console)], 2)}${trouble.failed.length ? ` (${short([...new Set(trouble.failed)], 3)})` : ""}`);
        else if (typeof took === "object" && took) say(took.level, name, took.detail);
        else say("ok", name, "");
        return true;
      } catch (err) {
        failedStep = true;
        say("fail", name, `${String(err.message).split("\n").slice(0, 3).map((l) => l.trim()).filter((l) => l && !/^Call log/.test(l)).join(" ").replace(/\u001b\[\d+m/g, "").slice(0, 260)}. Picture: ${await shot(name)}`);
        return false;
      } finally {
        // Whatever a step left open is put away, so the next starts from a plain page.
        if (failedStep) await page.evaluate(() => {
          document.querySelectorAll(".modal").forEach((m) => (m.hidden = true));
          document.querySelectorAll("[data-daily-look]").forEach((e) => e.removeAttribute("data-daily-look"));
          window.scrollTo(0, 0);
        }).catch(() => {});
        await page.evaluate(() => document.querySelectorAll("#results details").forEach((d) => (d.open = false))).catch(() => {});
        failedStep = false;
        await page.waitForTimeout(pause);
      }
    };
    const timed = (ms, budget, what) => {
      const g = grade(ms, budget);
      return g === "ok" ? null : { level: g, detail: `${what} took ${Math.round(ms)} ms (budget ${budget[0]} ms)` };
    };
    await page.goto(site + "/", { waitUntil: "load", timeout: 30000 }).catch(() => {});
    await page.waitForSelector("#trait", { timeout: 15000 }).catch(() => {});

    const searched = await step("a search shows models", async () => {
      await page.fill("#trait", "coding help");
      const t0 = Date.now();
      if (profile.touch) await page.tap("#trait-go");
      else await page.press("#trait", "Enter");
      await page.waitForSelector("#found .model", { timeout: 15000 });
      const ms = Date.now() - t0;
      metrics.push({ profile: profile.name, page: "search", load: ms });
      const title = (await page.textContent("#found-title")).trim();
      if (!/model/.test(title)) throw new Error(`the heading over the results reads "${title}"`);
      return timed(ms, BUDGETS.search, "the results");
    });
    if (searched) {
      await step("results fit the screen", async () => {
        // With what is folded away under the results opened too.
        await page.evaluate(() => document.querySelectorAll("#results details").forEach((d) => (d.open = true)));
        await page.waitForTimeout(300);
        const layout = await page.evaluate(LAYOUT, Boolean(profile.touch));
        const bad = [];
        if (layout.overflow > 2) bad.push(`the results scroll sideways by ${layout.overflow}px`);
        if (layout.stickingOut.length) bad.push(short(layout.stickingOut, 3));
        if (layout.clipped.length) bad.push(short(layout.clipped, 3));
        if (bad.length) throw new Error(bad.join(". "));
      });
      await step("a model's window opens and closes", async () => {
        const t0 = Date.now();
        await press("#found .model >> nth=0");
        await page.waitForSelector("#modal:not([hidden])", { timeout: 10000 });
        const ms = Date.now() - t0;
        await page.waitForFunction(() => document.querySelector("#modal-title")?.textContent.trim().length > 0, null, { timeout: 10000 });
        const fits = await page.evaluate(() => {
          const card = document.querySelector("#modal .modal-card") ?? document.querySelector("#modal");
          const r = card.getBoundingClientRect();
          return { left: r.left, right: r.right, vw: document.documentElement.clientWidth };
        });
        if (fits.right > fits.vw + 2 || fits.left < -2) throw new Error(`the window is wider than the screen (${Math.round(fits.right - fits.left)}px on ${fits.vw}px)`);
        await press("#close-modal");
        await page.waitForSelector("#modal", { state: "hidden", timeout: 5000 });
        return timed(ms, BUDGETS.window, "the window");
      });
      if (!profile.touch) {
        await step("Escape closes a model's window", async () => {
          await page.click("#found .model >> nth=0");
          await page.waitForSelector("#modal:not([hidden])", { timeout: 10000 });
          await page.keyboard.press("Escape");
          await page.waitForSelector("#modal", { state: "hidden", timeout: 5000 });
        });
      }
    }
    // Comparing models, as far as it goes for nothing: the picking and the
    // set-up. Start is never pressed, and could rent nothing if it were.
    await step("models are picked to compare and the comparison set up", async () => {
      await page.fill("#trait", "photo editing");
      if (profile.touch) await page.tap("#trait-go");
      else await page.press("#trait", "Enter");
      await page.waitForSelector("#compare-pick:not([hidden])", { timeout: 20000 });
      await press("#compare-pick");
      // Two the site can plan for: a model Hugging Face has since taken
      // down is still in the results, and is not what is being checked.
      const offered = await page.evaluate(() => [...document.querySelectorAll("#found .model:not(.unpickable)")].map((card) => card.dataset.id));
      const known = [];
      for (const id of offered.slice(0, 8)) {
        if (known.length === 2) break;
        const res = await context.request.get(`${site}/api/model?id=${encodeURIComponent(id)}&where=rented`);
        if (res.ok()) known.push(id);
      }
      if (known.length < 2) throw new Error(`of ${offered.length} models offered for picking, the site could plan for ${known.length}`);
      for (const id of known) {
        const card = page.locator(`#found .model[data-id="${id}"]`);
        await card.scrollIntoViewIfNeeded();
        if (profile.touch) await card.tap();
        else await card.click();
      }
      if (await page.locator("#modal").isVisible()) throw new Error("picking a model opened its window");
      const picked = (await page.textContent("#compare-count")).trim();
      if (!/^2 picked/.test(picked)) throw new Error(`after two picks the bar reads "${picked.slice(0, 80)}"`);
      const layout = await page.evaluate(LAYOUT, Boolean(profile.touch));
      if (layout.overflow > 2) throw new Error(`picking makes the page scroll sideways by ${layout.overflow}px`);
      await press("#compare-setup");
      await page.waitForSelector("#compare:not([hidden])", { timeout: 5000 });
      await page.waitForFunction(() => document.querySelector("#compare-machine")?.textContent.trim().length > 0, null, { timeout: 20000 });
      const fits = await page.evaluate(() => {
        const r = document.querySelector("#compare .modal-card").getBoundingClientRect();
        return { left: r.left, right: r.right, vw: document.documentElement.clientWidth };
      });
      if (fits.right > fits.vw + 2 || fits.left < -2) throw new Error(`the set-up is wider than the screen (${Math.round(fits.right - fits.left)}px on ${fits.vw}px)`);
      for (const id of ["#compare-prompt", "#compare-picture", "#compare-efforts input >> nth=0", "#compare-go"]) if (!(await page.locator(id).isVisible())) throw new Error(`${id} is not on show`);
      const where = (await page.textContent("#compare-machine")).trim();
      if (!/GPU|card/.test(where)) throw new Error(`the set-up does not say where it runs: "${where.slice(0, 80)}"`);
      await press("#compare-close");
      await page.waitForSelector("#compare", { state: "hidden", timeout: 5000 });
      await page.locator("#compare-cancel").scrollIntoViewIfNeeded();
      await press("#compare-cancel");
      await page.waitForSelector("#compare-bar", { state: "hidden", timeout: 5000 });
      if (await page.locator("#found .compare-tick").count()) throw new Error("the cards still read as a choice after Cancel");
    });
    // The test for a feature needs a model that is set up, and Claude to
    // mark it, so it is not run. Its menu is drawn here as a model's
    // window would draw it: the test is offered, and says what it sends.
    await step("the test for a feature is offered, and says what it sends", async () => {
      const menu = await page.evaluate(() => {
        if (typeof renderFeatureTest !== "function") return null;
        const box = document.createElement("div");
        box.hidden = true;
        document.body.appendChild(box);
        renderFeatureTest(box, "daily-check");
        const out = { button: box.querySelector("[data-feature=cyber]")?.textContent.trim() ?? "", words: box.querySelector(".feature-option")?.textContent ?? "" };
        box.remove();
        return out;
      });
      if (!menu) throw new Error("the page has no test for a feature");
      if (!menu.button) throw new Error("the menu offers no test");
      if (!/Anthropic/.test(menu.words)) throw new Error("the menu does not say that the answers go to Anthropic");
    });
    await step("Browse lists models by kind", async () => {
      await page.evaluate(() => document.querySelector("#nav-browse").scrollIntoView());
      await press("#nav-browse");
      await page.waitForSelector("#browse:not([hidden])", { timeout: 10000 });
      await page.waitForSelector("#picks > *, #models > *", { timeout: 15000 });
      const layout = await page.evaluate(LAYOUT, Boolean(profile.touch));
      const bad = [];
      if (layout.overflow > 2) bad.push(`Browse scrolls sideways by ${layout.overflow}px`);
      if (layout.stickingOut.length) bad.push(short(layout.stickingOut, 3));
      if (layout.clipped.length) bad.push(short(layout.clipped, 3));
      if (bad.length) throw new Error(bad.join(". "));
      // A kind picked from the row under the search box shows that kind's models.
      const chip = page.locator("#home-categories [data-cat]").nth(1);
      await chip.scrollIntoViewIfNeeded();
      const kind = (await chip.innerText()).trim();
      if (profile.touch) await chip.tap();
      else await chip.click();
      await page.waitForFunction(() => document.querySelector("#home-categories .on, #home-categories [aria-pressed=true], .tab.on") && document.querySelectorAll("#picks > *, #models > *").length > 0, null, { timeout: 10000 }).catch(() => {
        throw new Error(`picking "${kind}" showed no models`);
      });
    });
    await step("the name in the bar goes home", async () => {
      await press("#nav-home");
      await page.waitForSelector("#home:not([hidden])", { timeout: 8000 });
    });
    // The name is a link home and loads the page afresh: who is visiting is
    // not known to it for a moment, and until then it shows neither.
    await page.waitForSelector("#sign-in:not([hidden]), #open-settings:not([hidden])", { timeout: 10000 }).catch(() => {});
    if (await page.locator("#sign-in").isVisible().catch(() => false)) {
      await step("Sign in and Create account open and swap", async () => {
        await press("#sign-in");
        await page.waitForSelector("#signin:not([hidden])", { timeout: 5000 });
        for (const id of ["#signin-email", "#signin-password"]) if (!(await page.locator(id).isVisible())) throw new Error(`${id} is not on show`);
        await press("#to-signup");
        await page.waitForSelector("#signup:not([hidden])", { timeout: 5000 });
        if (await page.locator("#signin").isVisible()) throw new Error("both windows are open at once");
        await press("#close-signup");
        await page.waitForSelector("#signup", { state: "hidden", timeout: 5000 });
      });
    }
    // Settings come with an account; the daily visit has none.
    await step("a visitor is shown no Settings", async () => {
      if (await page.locator("#open-settings").isVisible()) throw new Error("the Settings button shows to someone who is not signed in");
    });
    await step("the links at the foot of the page lead somewhere", async () => {
      for (const [href, heading] of [["/how", /./], ["/about", /./]]) {
        await page.goto(site + "/", { waitUntil: "load" });
        // The foot gains its Privacy link once the page knows where it is,
        // and the links beside it move over: a click before that lands
        // between two of them.
        await page.waitForSelector("#sign-in:not([hidden]), #open-settings:not([hidden])", { timeout: 10000 }).catch(() => {});
        const link = page.locator(`footer a[href="${href}"], .hero-links a[href="${href}"]`).first();
        await link.scrollIntoViewIfNeeded();
        await Promise.all([page.waitForURL(`**${href}`, { timeout: 15000 }), profile.touch ? link.tap() : link.click()]);
        const h1 = (await page.textContent("h1").catch(() => "")) ?? "";
        if (!heading.test(h1.trim())) throw new Error(`${href} has no heading`);
      }
    });

    // ---- signed in: the account does what its window says -----------------------
    if (account && signedInHere) {
      await page.goto(site + "/", { waitUntil: "load" });
      const inOk = await step("signing in with a password works", async () => {
        await press("#sign-in");
        await page.waitForSelector("#signin:not([hidden])", { timeout: 5000 });
        await page.fill("#signin-email", account.email);
        await page.fill("#signin-password", account.password);
        await page.press("#signin-password", "Enter");
        await page.waitForSelector("#account:not([hidden])", { timeout: 15000 });
        if (await page.locator("#signin").isVisible()) throw new Error("the sign-in window stayed open");
      });
      if (inOk) {
        let before = "";
        const setName = async (name) => {
          await press("#account");
          await page.waitForSelector("#account-view:not([hidden])", { timeout: 5000 });
          await page.locator("#edit-account summary").click();
          before ||= await page.inputValue("#edit-name");
          await page.fill("#edit-name", name);
          await page.locator("#account-edit button[type=submit]").click();
          // "Saved." comes once the page has read the account back. Going on
          // before that cuts the reading off, which Safari tells the page
          // as a failed load and the step then takes for an error.
          await page.waitForFunction((n) => document.querySelector("#edit-name")?.value === n && !document.querySelector("#edit-error")?.textContent.trim() && /^Saved/.test(document.querySelector("#notice:not([hidden])")?.textContent ?? ""), name, { timeout: 15000 });
          if (await page.locator("#account-view").isVisible()) await press("#close-account");
        };
        await step("changing the name changes it everywhere, and it stays changed", async () => {
          const probe = `Daily ${String(Date.now()).slice(-5)}`;
          await setName(probe);
          await page.waitForFunction((n) => document.querySelector("#account")?.textContent.includes(n.split(" ")[0]), probe, { timeout: 5000 });
          await page.reload({ waitUntil: "load" });
          await page.waitForSelector("#account:not([hidden])", { timeout: 15000 });
          const shownName = await page.textContent("#account");
          if (!shownName.includes("Daily")) throw new Error(`after a reload the bar shows "${shownName.trim()}"`);
          await setName(before || "Tester");
          await page.waitForFunction((n) => document.querySelector("#account")?.textContent.includes(n.split(" ")[0]), before || "Tester", { timeout: 5000 });
        });
        // Describing the test is free; starting one is not, and nothing here does.
        await step("the test for a feature says what it will ask", async () => {
          const res = await context.request.get(`${site}/api/feature-test`);
          if (res.status() !== 200) throw new Error(`asked what the test is, the site answered ${res.status()}`);
          const test = await res.json();
          if (test.feature !== "cyber" || test.levels?.length !== 5 || !(test.minutes > 0)) throw new Error(`the test is described as ${JSON.stringify(test).slice(0, 160)}`);
        });
        await step("signing out signs out, here and on the server", async () => {
          const kept = (await context.cookies(site)).find((c) => c.name === "hf_session");
          if (kept && !kept.httpOnly) throw new Error("the session cookie can be read by scripts (not HttpOnly)");
          if (kept && site.startsWith("https:") && !kept.secure) throw new Error("the session cookie is sent over plain http (not Secure)");
          if (kept && !/lax|strict/i.test(kept.sameSite ?? "")) throw new Error(`the session cookie goes along with requests from other sites (SameSite ${kept.sameSite})`);
          await press("#account");
          await page.waitForSelector("#account-view:not([hidden])", { timeout: 5000 });
          await page.locator("#sign-out").click();
          await page.waitForSelector("#sign-in:not([hidden])", { timeout: 10000 });
          if (kept) {
            const again = await context.request.get(`${site}/api/state`, { headers: { Cookie: `hf_session=${kept.value}` } });
            if ((await again.json()).user) throw new Error("the old session still opens the account after signing out");
          }
        });
      }
    }
    if (spends.length) say("fail", "nothing was spent", `a check tried ${short([...new Set(spends)], 4)}; it was stopped before it left the browser`);
    else say("ok", "nothing was spent", "");
  } finally {
    await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 5000))]).catch(() => {});
  }
  return { requests, links: [...links] };
}

// Yesterday's picture of a page against today's, counted in a browser.
export async function comparePictures({ dir, keep, note }) {
  const today = path.join(dir, "pictures");
  if (!fs.existsSync(today)) return;
  fs.mkdirSync(keep, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage();
  try {
    for (const file of fs.readdirSync(today).filter((f) => f.endsWith(".png"))) {
      const now = path.join(today, file);
      const was = path.join(keep, file);
      if (fs.existsSync(was)) {
        const data = (f) => `data:image/png;base64,${fs.readFileSync(f).toString("base64")}`;
        const diff = await page.evaluate(async ([a, b]) => {
          const load = (src) => new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = reject;
            img.src = src;
          });
          const [x, y] = await Promise.all([load(a), load(b)]);
          if (x.width !== y.width) return { size: `${x.width} by ${x.height} then, ${y.width} by ${y.height} now`, changed: 1 };
          const h = Math.min(x.height, y.height);
          const px = (img) => {
            const c = document.createElement("canvas");
            c.width = img.width;
            c.height = h;
            const g = c.getContext("2d", { willReadFrequently: true });
            g.drawImage(img, 0, 0);
            return g.getImageData(0, 0, img.width, h).data;
          };
          const [p, q] = [px(x), px(y)];
          let n = 0;
          for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]) > 48) n++;
          const taller = Math.abs(x.height - y.height) / Math.max(x.height, y.height);
          return { changed: n / (p.length / 4) + taller, size: x.height !== y.height ? `${x.height}px tall then, ${y.height}px now` : "" };
        }, [data(was), data(now)]);
        const where = file.replace(/\.png$/, "");
        if (diff.changed > 0.02) note({ suite: "pages", level: "warn", check: "looks as it did yesterday", where, detail: `${(diff.changed * 100).toFixed(1)}% of the page looks different from the last run${diff.size ? ` (${diff.size})` : ""}. Fine if it was changed on purpose; today's picture is pictures/${file}.` });
        else note({ suite: "pages", level: "ok", check: "looks as it did yesterday", where, detail: "" });
      }
      fs.copyFileSync(now, was);
    }
  } finally {
    await browser.close();
  }
}
