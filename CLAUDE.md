# CLAUDE.md — Architectural Rules for `Lonely-host`

This file defines strict engineering constraints for AI coding agents working in `Lonely-host` (`PS5 Relapse Exploit Host`).

---

## 1. Core Stability & Main-Thread Rules
- **NEVER block the main thread** during WebKit heap setup (`ps5/src/webkit.js`) or kernel exploitation (`ps5/src/kexp.js`).
- **NEVER introduce heavy DOM reflows, synchronous layout thrashing, or expensive CSS animations** while the exploit is actively running.
- **Do NOT modify core exploit primitives** (`webkit.js`, `kexp.js`, `rop.js`, `relapse_exploit.js`, `firmware.js`, `offsets/`) when asked to fix UI or theme issues. The host currently achieves a ~100% success rate—preserve that stability at all costs.

---

## 2. Theme & UI Decoupling
- **Keep custom theme CSS and assets strictly isolated** from core payload execution logic.
- Visual updates to the **God of War** (`ps5/index.html`) or **GTA** themes must remain within HTML/CSS and non-blocking UI hooks (`ps5/src/site.js`).
- When fixing minor layout issues (e.g., mobile responsiveness, card alignment, glassmorphism opacity, or medallion sizing), verify that no `addEventListener` or DOM mutation interferes with `#runBtn`, `#console`, or payload dispatch.

---

## 3. Caching & Deployment Discipline
- Whenever any file in `ps5/` is modified (HTML, JS, CSS, or payloads), **bump the version** in `ps5/sw.js` (`CACHE_NAME`). The service worker is the only offline cache layer; AppCache is no longer used.
- Keep `Lonely-host` (PS5) strictly separate from `lonely2-host` (PS4). Never cross-contaminate PS4 binaries into `ps5/payloads/`.
