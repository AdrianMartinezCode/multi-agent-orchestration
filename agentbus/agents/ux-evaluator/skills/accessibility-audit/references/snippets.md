# Snippets for `browser_evaluate`

Each is a `function` for `mcp__browser__browser_evaluate`; all were run on a test page. They measure; you still look at the screenshot before you write a finding. A colour the browser reports as `color(...)` or `oklch(...)`, or a background image or gradient, is listed as not measured: say so in the report.

## 1. Structure, names, targets

```js
() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
  const sel = (e) => e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + (typeof e.className === "string" && e.className.trim() ? "." + e.className.trim().split(/\s+/)[0] : "");
  const label = (e) => (e.getAttribute("aria-label") || (e.getAttribute("aria-labelledby") || "").split(" ").map((i) => document.getElementById(i)?.innerText || "").join(" ") || [...(e.labels || [])].map((l) => l.innerText).join(" ") || (/^(submit|button|reset)$/.test(e.type) ? e.value : "") || e.innerText || e.title || e.querySelector("img[alt]")?.alt || "").trim();
  const ui = [...document.querySelectorAll("a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab],[role=checkbox],[role=menuitem],[tabindex]")].filter(vis);
  const rect = (e) => { const r = e.getBoundingClientRect(); return `${Math.round(r.width)}x${Math.round(r.height)}@${Math.round(r.left)},${Math.round(r.top)}`; };
  const levels = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6")].filter(vis).map((h) => +h.tagName[1]);
  const tab = ui.filter((e) => e.tabIndex >= 0);
  return {
    lang: document.documentElement.lang || null, title: document.title,
    h1: levels.filter((l) => l === 1).length, headingJumps: levels.filter((l, i) => i && l - levels[i - 1] > 1),
    landmarks: { main: !!document.querySelector("main,[role=main]"), nav: !!document.querySelector("nav,[role=navigation]"), header: !!document.querySelector("header,[role=banner]") },
    noName: ui.filter((e) => !label(e)).map((e) => sel(e) + " " + rect(e)).slice(0, 15),
    imgNoAlt: [...document.images].filter((i) => vis(i) && !i.hasAttribute("alt")).map((i) => i.src.slice(-40)).slice(0, 10),
    small: ui.filter((e) => { const r = e.getBoundingClientRect(); return (r.width < 24 || r.height < 24) && !(e.tagName === "A" && getComputedStyle(e).display === "inline"); }).map((e) => sel(e) + " " + rect(e) + " " + label(e).slice(0, 20)).slice(0, 20),
    clickNotFocusable: [...document.querySelectorAll("body *")].filter((e) => vis(e) && getComputedStyle(e).cursor === "pointer" && !e.closest("a[href],button,input,select,textarea,summary,[role],[tabindex]")).map((e) => sel(e) + " " + rect(e)).slice(0, 10),
    positiveTabindex: ui.filter((e) => e.tabIndex > 0).length,
    orderJumps: tab.map((e, i) => (i && e.getBoundingClientRect().top < tab[i - 1].getBoundingClientRect().top - 40 ? i + ":" + sel(e) : null)).filter(Boolean).slice(0, 10),
  };
}
```

`small` lists targets under 24×24 px: check each against the 2.5.8 exceptions (inline link in a sentence, or no other target within a 24 px circle around it) before it becomes a finding. `orderJumps` are candidates only (a second column legitimately starts higher): confirm against the screenshot.

## 2. Text contrast

```js
() => {
  const parse = (c) => { const m = c.match(/^rgba?\(([^)]+)\)$/); if (!m) return null; const p = m[1].split(/[ ,\/]+/).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 }; };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const over = (t, b) => ({ r: t.r * t.a + b.r * (1 - t.a), g: t.g * t.a + b.g * (1 - t.a), b: t.b * t.a + b.b * (1 - t.a), a: 1 });
  const bgOf = (el) => { const layers = []; for (let e = el; e; e = e.parentElement) { const s = getComputedStyle(e); if (s.backgroundImage !== "none") return null; const c = parse(s.backgroundColor); if (!c) return null; if (c.a > 0) layers.push(c); if (c.a === 1) break; } return layers.reduceRight((acc, l) => over(l, acc), { r: 255, g: 255, b: 255, a: 1 }); };
  const seen = new Map(); const skipped = [];
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode()); ) {
    const el = n.parentElement; if (!n.textContent.trim() || !el || ["SCRIPT", "STYLE"].includes(el.tagName)) continue;
    const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
    if (r.width === 0 || r.height === 0 || s.visibility === "hidden") continue;
    const fg = parse(s.color), bg = bgOf(el);
    if (!fg || !bg) { skipped.push(el.tagName.toLowerCase() + ":" + n.textContent.trim().slice(0, 20)); continue; }
    const f = over(fg, bg), [hi, lo] = [lum(f), lum(bg)].sort((a, b) => b - a);
    const ratio = (hi + 0.05) / (lo + 0.05);
    const px = parseFloat(s.fontSize), large = px >= 24 || (px >= 18.66 && +s.fontWeight >= 700);
    const need = large ? 3 : 4.5;
    if (ratio < need) { const k = s.color + "|" + JSON.stringify(bg); const e = seen.get(k) || { ratio: +ratio.toFixed(2), need, fg: s.color, bg: `rgb(${Math.round(bg.r)},${Math.round(bg.g)},${Math.round(bg.b)})`, count: 0, example: "" }; e.count++; e.example ||= el.tagName.toLowerCase() + ":" + n.textContent.trim().slice(0, 30); seen.set(k, e); }
  }
  return { failing: [...seen.values()].sort((a, b) => a.ratio - b.ratio).slice(0, 15), notMeasured: skipped.slice(0, 10) };
}
```

Run it in each state you captured, and again after `browser_emulate_media` with `colorScheme` `dark` and `light` (the page follows the system scheme). Disabled controls are exempt from 1.4.3; hover, selected and focus states are not. For UI parts (borders of inputs, icons, focus rings, 1.4.11, 3 : 1) read the colours with `getComputedStyle` on the element and compute the ratio the same way.

## 3. After each `browser_press_key` Tab

```js
() => {
  const e = document.activeElement; if (!e || e === document.body) return { focus: "none (body)" };
  const s = getComputedStyle(e), r = e.getBoundingClientRect();
  const cx = Math.min(Math.max(r.left + r.width / 2, 0), innerWidth - 1), cy = Math.min(Math.max(r.top + r.height / 2, 0), innerHeight - 1);
  const top = document.elementFromPoint(cx, cy);
  const ring = s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0 ? `outline ${s.outlineWidth} ${s.outlineColor}` : s.boxShadow !== "none" ? `shadow ${s.boxShadow}` : "none";
  return { focus: e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + " " + (e.getAttribute("aria-label") || e.innerText || "").trim().slice(0, 30), role: e.getAttribute("role"), rect: [r.left, r.top, r.width, r.height].map(Math.round), indicator: ring, matches_focus_visible: e.matches(":focus-visible"), offscreen: r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth, coveredBy: top && !e.contains(top) && !top.contains(e) ? top.tagName.toLowerCase() + (top.className ? "." + String(top.className).split(" ")[0] : "") : null, inDialog: !!e.closest("dialog,[role=dialog],[aria-modal=true]") };
}
```

`indicator: "none"` with `matches_focus_visible: true` is a missing focus ring (2.4.7); `coveredBy` set means a sticky bar or panel sits over the focused control (2.4.11); `focus: none (body)` after Tab means focus was lost. An indicator that exists still needs a screenshot to judge its 3 : 1 contrast (2.4.7 and 1.4.11).
