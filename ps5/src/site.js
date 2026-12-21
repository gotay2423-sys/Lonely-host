import { establishPrimitive } from "./webkit.js";
import { installWindowP } from "./utils/mem.js";

const output = document.getElementById("console");
const statusText = document.getElementById("statusText");
const statusLed = document.getElementById("statusLed");
const fwText = document.getElementById("fwText");
const runBtn = document.getElementById("runBtn");
const autoJbToggle = document.getElementById("autoJbToggle");
const elfldrChip = document.getElementById("elfldrChip");
const elfldrLed = document.getElementById("elfldrLed");
const elfldrText = document.getElementById("elfldrText");
const cacheChip = document.getElementById("cacheChip");
const cacheLed = document.getElementById("cacheLed");
const cacheText = document.getElementById("cacheText");
const resetCacheBtn = document.getElementById("resetCacheBtn");
const resetCacheLed = document.getElementById("resetCacheLed");
const resetCacheText = document.getElementById("resetCacheText");

// Auto-display detected firmware on load
if (fwText) {
  fwText.textContent = window.fw_str ? window.fw_str : "7.00 - 13.60";
}

function setStatus(text, state = "normal") {
  if (statusText) statusText.textContent = text;
  if (statusLed) {
    statusLed.className = "led";
    if (state === "running") statusLed.classList.add("led-yellow");
    else if (state === "success") statusLed.classList.add("led-green");
    else if (state === "error") statusLed.classList.add("led-red");
  }
}

function updateElfldrStatus(online) {
  if (elfldrLed) {
    elfldrLed.className = "led " + (online ? "led-green" : "led-yellow");
  }
  if (elfldrText) {
    elfldrText.textContent = "ELFLDR :9021 " + (online ? "(ACTIVE)" : "(IDLE)");
  }
}

// Hard cap on console DOM nodes. PS5 WebKit stalls when the log panel grows
// without bound, so old lines are dropped once the cap is reached.
const LOG_MAX_NODES = 80;

function writeLog(message, type = "log", replace = false) {
  if (!output) return;
  let line = replace ? output.lastElementChild : null;
  if (!line) {
    line = document.createElement("div");
    output.appendChild(line);
  }

  // Add color class based on message type
  if (type === "error") {
    line.className = "log-error";
  } else if (type === "warn") {
    line.className = "log-warn";
  } else if (type === "success") {
    line.className = "log-success";
  } else {
    line.className = "log-info";
  }

  let marker = "*";
  if (type === "error") marker = "-";
  if (type === "warn") marker = "!";
  if (type === "info" || type === "success") marker = "+";
  line.textContent = `[${marker}] ${message}`;

  // Trim the oldest lines so the panel never exceeds LOG_MAX_NODES children.
  while (output.childNodes.length > LOG_MAX_NODES) {
    output.removeChild(output.firstChild);
  }

  // Keep internal scroll at bottom without moving parent window scroll position
  const prevWindowY = window.pageYOffset || document.documentElement.scrollTop || 0;
  output.scrollTop = output.scrollHeight;
  if ((window.pageYOffset || document.documentElement.scrollTop || 0) !== prevWindowY) {
    window.scrollTo(0, prevWindowY);
  }
}

function writeEvent(name, detail, type) {
  writeLog(detail == null || detail === "" ? name : `${name}: ${detail}`,
    type || (name === "Failed" ? "error" : "log"));
}

window.writeLog = writeLog;
window.jb = { mark: writeEvent };

// Surface uncaught failures in the console panel instead of losing them.
window.addEventListener("error", (event) => {
  if (!event) return;
  const detail = event.message || "uncaught error";
  const where = event.filename ? ` @ ${event.filename}:${event.lineno}:${event.colno}` : "";
  const stack = event.error && event.error.stack ? `\n${event.error.stack}` : "";
  writeLog(`Uncaught: ${detail}${where}${stack}`, "error");
});

window.addEventListener("unhandledrejection", (event) => {
  const reason = event && event.reason;
  const detail = reason && reason.message ? reason.message : String(reason);
  const stack = reason && reason.stack ? `\n${reason.stack}` : "";
  writeLog(`Unhandled rejection: ${detail}${stack}`, "error");
});

let ropInitPromise = null;
async function ensureRopRuntime() {
  if (window.ropRuntime && window.ropRuntime.p && window.ropRuntime.chain) {
    return window.ropRuntime;
  }
  if (ropInitPromise) {
    return await ropInitPromise;
  }
  ropInitPromise = (async () => {
    try {
      // Ensure offset file has finished parsing if loaded asynchronously
      if (typeof OFFSET_wk_host_constructor_candidates === "undefined") {
        for (let i = 0; i < 30; i++) {
          if (typeof OFFSET_wk_host_constructor_candidates !== "undefined") break;
          await new Promise((r) => setTimeout(r, 50));
        }
      }
      writeLog("Starting WebKit userland bridge...", "info");
      const primitive = await getPrimitive();
      writeLog(`WebKit base: 0x${getWebKitBase().toString(16)}`, "info");
      const { p, chain } = await window.prepareRop(primitive);
      window.ropRuntime = { p, chain };
      return window.ropRuntime;
    } finally {
      ropInitPromise = null;
    }
  })();
  return await ropInitPromise;
}

/* ---------- Lite / Exploit-Safe mode ---------- */
// While the exploit runs, drop the heavy art (gow_bg.jpg, kratos_crest.png),
// kill CSS animations/transitions and hide composited layers so WebKit keeps
// GPU/RAM headroom for the JSC heap spray and the kernel chain.
let exploitSafeActive = false;

function setExploitSafeMode(on) {
  if (on === exploitSafeActive) return;
  exploitSafeActive = on;
  const root = document.documentElement;
  if (!root) return;
  if (on) {
    root.className = (root.className + " exploit-safe").trim();
  } else {
    root.className = root.className.replace(/\s*exploit-safe\b/g, "").trim();
  }
}

window.setExploitSafeMode = setExploitSafeMode;

/* ---------- Payload prefetch (before kernel takeover) ---------- */
// Payload bytes are pulled into memory while the network/cache state is still
// healthy, so dispatch after the kernel exploit cannot stall on a fetch.
const PREFETCH_PAYLOADS = ["nexHEN-PS5.elf"];
window._payloadPrefetch = window._payloadPrefetch || {};

async function prefetchPayloads(names) {
  for (const name of names) {
    if (window._payloadPrefetch[name]) continue;
    try {
      const resp = await fetch("./payloads/" + encodeURIComponent(name) + "?v=" + Date.now(), { cache: "no-store" });
      if (!resp.ok) {
        writeLog(`Pre-fetch skipped for ${name}: HTTP ${resp.status}`, "warn");
        continue;
      }
      const bytes = new Uint8Array(await resp.arrayBuffer());
      window._payloadPrefetch[name] = bytes;
      writeLog(`Pre-fetched ${name} (${Math.round(bytes.length / 1024)} KB) into memory.`, "info");
    } catch (err) {
      writeLog(`Pre-fetch failed for ${name}: ${err.message}`, "warn");
    }
  }
}

function markJailbroken(reason) {
  window._jbCompleted = true;
  setStatus("JAILBROKEN", "success");
  updateElfldrStatus(true);
  if (runBtn) {
    runBtn.textContent = "JAILBROKEN";
    runBtn.classList.add("btn-success");
    runBtn.disabled = true;
  }
  if (reason) writeLog(reason, "success");
  if (typeof window.setJbStatusLine === "function") {
    window.setJbStatusLine("Jailbreak complete \u2014 ready for payloads");
  }
}

/* ---------- Pre-Flight ELF Loader Probing ---------- */

async function probeElfLoader(autoInit = false) {
  // 1. If hosted with local server (serve.py), probe the server's API
  try {
    const probeReq = await fetch("/api/probe", { cache: "no-store", signal: AbortSignal.timeout(1500) });
    if (probeReq.ok) {
      const data = await probeReq.json();
      if (data.online) {
        updateElfldrStatus(true);
        setStatus("JAILBROKEN", "success");
        if (runBtn) {
          runBtn.textContent = "JAILBROKEN";
          runBtn.classList.add("btn-success");
        }
        return { online: true };
      }
    }
  } catch (_) {
    // Local API not present or not running locally
  }

  // 2. If running on public host (e.g. GitHub Pages), verify via ROP socket
  let rop = window.ropRuntime;
  if (!rop || !rop.chain || !rop.p) {
    if (autoInit) {
      try {
        rop = await ensureRopRuntime();
      } catch (err) {
        updateElfldrStatus(false);
        return { online: false, reason: "WebKit userland bridge failed: " + err.message };
      }
    } else {
      updateElfldrStatus(false);
      return { online: false, reason: "Kernel exploit has not been run yet. Click RUN EXPLOIT first." };
    }
  }

  try {
    const online = typeof window.jbProbeElfldr === "function"
      ? await window.jbProbeElfldr(rop)
      : false;
    if (online) {
      updateElfldrStatus(true);
      setStatus("JAILBROKEN", "success");
      if (runBtn) {
        runBtn.textContent = "JAILBROKEN";
        runBtn.classList.add("btn-success");
      }
      return { online: true };
    }
    updateElfldrStatus(false);
    return { online: false, reason: "Connection to 127.0.0.1:9021 refused (elfldr not responding)." };
  } catch (e) {
    updateElfldrStatus(false);
    return { online: false, reason: e.message || "Unknown socket error while probing 9021." };
  }
}

async function getPrimitive() {
  setStatus("STAGE 1: WEBKIT", "running");
  writeLog("Starting WebKit exploit");
  const primitive = installWindowP(await establishPrimitive(writeEvent));
  if (!primitive || typeof primitive.read8 !== "function")
    throw new Error("Memory primitive unavailable");

  writeLog("ARW ready", "success");
  return primitive;
}

function getWebKitBase() {
  const ctor = globalThis.__ps5NativeCtor;
  if (typeof ctor !== "number" || typeof OFFSET_wk_host_constructor_candidates === "undefined")
    throw new Error("WebKit base inputs are unavailable");

  for (const offset of OFFSET_wk_host_constructor_candidates) {
    const base = ctor - offset;
    if (base >= 0x800000000 && base < 0x900000000 && base % 0x4000 === 0)
      return base;
  }

  throw new Error("WebKit base not found");
}

async function run() {
  if (window._jbCompleted) {
    writeLog("[+] System is ALREADY jailbroken in this session.", "success");
    return;
  }
  if (runBtn) {
    runBtn.disabled = true;
    runBtn.textContent = "EXPLOITING...";
    runBtn.classList.remove("btn-success");
  }
  setStatus("INITIALIZING...", "running");

  const rejection = window.firmware.rejection();
  if (rejection)
    throw new Error(rejection);

  writeLog("Credits: Sonic_Iso, Jordy, ntfargo, ufm42, Dr. Yenyen, TheFlow, SlidyBat, Flatz, cow, nhk, bollarz, Sleirsgoevy, EchoStretch, EarthOnion", "info");
  writeLog(`Agent: ${navigator.userAgent}`, "info");
  writeLog(`Firmware: ${window.fw_str}`, "info");

  setExploitSafeMode(true);
  try {
    const rop = await ensureRopRuntime();

    // Pre-exploit safety gate: if elfldr already answers on 127.0.0.1:9021 or
    // the process is already root, skip kernel exploitation entirely.
    setStatus("STAGE 2: SAFETY GATE", "running");
    const gate = typeof window.jbPreflight === "function"
      ? await window.jbPreflight(rop)
      : { alreadyJailbroken: false };
    if (gate.alreadyJailbroken) {
      const why = [];
      if (gate.elfldr) why.push("elfldr already listening on :9021");
      if (gate.root) why.push("process already running as root");
      markJailbroken(`Pre-flight gate: ${why.join(" and ")} - skipping kernel exploit.`);
      return;
    }
    if (gate.reason) writeLog(`Pre-flight gate note: ${gate.reason}`, "warn");
    writeLog("Pre-flight gate: elfldr idle, uid != 0 - kernel exploit required.", "info");

    // Pull auto-dispatched payloads into memory before kernel takeover.
    await prefetchPayloads(PREFETCH_PAYLOADS);

    setStatus("STAGE 3: KERNEL", "running");
    const { runKernelExploit } = await import("./relapse_exploit.js");
    const result = await runKernelExploit(rop.p, rop.chain, writeLog);
    if (!result || !result.done)
      throw new Error("Kernel exploit did not finish");

    window._jbCompleted = true;
    writeLog("Kernel exploit complete! elfldr is listening on port 9021", "success");
    setStatus("JAILBROKEN", "success");
    updateElfldrStatus(true);
    if (runBtn) {
      runBtn.textContent = "JAILBROKEN";
      runBtn.classList.add("btn-success");
      runBtn.disabled = true;
    }
    if (typeof window.setJbStatusLine === "function") {
      window.setJbStatusLine("Jailbreak complete \u2014 ready for payloads");
    }
  } finally {
    // Restore the full theme once the exploit has finished (success or not).
    setExploitSafeMode(false);
  }
}

function handleRunError(error) {
  const msg = error instanceof Error ? error.message : String(error);
  writeLog(msg, "error");
  setStatus("FAILED", "error");
  if (runBtn) {
    runBtn.disabled = false;
    runBtn.textContent = "RETRY EXPLOIT";
  }
}

if (runBtn) {
  runBtn.addEventListener("click", () => {
    run().catch(handleRunError);
  });
}

/* ---------- Auto-Run on Load ---------- */
let autoRunTimer = null;
const isAutoRun = localStorage.getItem("lonely_auto_run") === "1";

if (autoJbToggle) {
  autoJbToggle.checked = isAutoRun;
  autoJbToggle.addEventListener("change", (e) => {
    const enabled = e.target.checked;
    localStorage.setItem("lonely_auto_run", enabled ? "1" : "0");
    writeLog(enabled ? "Auto-run enabled for future visits." : "Auto-run disabled.", "info");
  });
}

if (isAutoRun && runBtn && !runBtn.disabled) {
  let countdown = 3;
  writeLog(`Auto-run enabled. Starting in ${countdown}s... (Click button to cancel)`, "info");
  runBtn.textContent = `STARTING IN ${countdown}s (CANCEL)`;

  const cancelAutoRun = () => {
    if (autoRunTimer) {
      clearTimeout(autoRunTimer);
      autoRunTimer = null;
      runBtn.textContent = "RUN EXPLOIT";
      writeLog("Auto-run cancelled by user.", "info");
    }
  };

  runBtn.addEventListener("click", cancelAutoRun, { once: true });

  const stepAutoRun = () => {
    countdown--;
    if (countdown > 0) {
      runBtn.textContent = `STARTING IN ${countdown}s (CANCEL)`;
      autoRunTimer = setTimeout(stepAutoRun, 1000);
    } else {
      autoRunTimer = null;
      runBtn.removeEventListener("click", cancelAutoRun);
      run().catch(handleRunError);
    }
  };
  autoRunTimer = setTimeout(stepAutoRun, 1000);
}

/* ---------- Dual-Mode Payload Dispatcher ---------- */
async function sendPayloadViaRop(bytes, payloadName) {
  const rop = window.ropRuntime;
  if (!rop || !rop.chain || !rop.p) {
    throw new Error("ROP runtime unavailable. Run the exploit first.");
  }
  const { p, chain } = rop;
  if (!rop._probeSockaddr) {
    const sa = p.malloc(0x10, 1);
    p.write1(sa.add32(0x00), 0x10); // len
    p.write1(sa.add32(0x01), 0x02); // AF_INET
    p.write2(sa.add32(0x02), ((9021 & 0xff) << 8) | ((9021 >>> 8) & 0xff)); // htons(9021)
    p.write4(sa.add32(0x04), 0x0100007f); // 127.0.0.1 in network byte order
    rop._probeSockaddr = sa;
  }
  const sockaddr = rop._probeSockaddr;

  const sockRes = await chain.syscall(SYS_SOCKET, 2, 1, 0);
  const fd = sockRes.low;
  if (fd < 0) throw new Error("Socket creation failed");

  try {
    const connRes = await chain.syscall(SYS_CONNECT, fd, sockaddr, 0x10);
    if (connRes.low !== 0) throw new Error("Could not connect to 127.0.0.1:9021 (is elfldr running?)");

    // Send payload in 16KB blocks using direct typed-array copy (zero per-byte ARW overhead)
    const CHUNK_SIZE = 16384;
    if (!rop._payloadChunkBuf) {
      rop._payloadChunkBuf = p.malloc(CHUNK_SIZE, 1);
    }
    const chunkBuf = rop._payloadChunkBuf;
    let sent = 0;
    while (sent < bytes.length) {
      const len = Math.min(CHUNK_SIZE, bytes.length - sent);
      chunkBuf.backing.set(bytes.subarray(sent, sent + len));
      const writeRes = await chain.syscall(SYS_WRITE, fd, chunkBuf, len);
      const written = writeRes.low | 0;
      if (written <= 0) throw new Error("Write failed at byte " + sent);
      sent += written;
    }
  } finally {
    await chain.syscall(SYS_CLOSE, fd);
  }
  return true;
}

async function dispatchPayload(payloadName, btn) {
  if (btn) {
    if (btn.disabled) return;
    btn.disabled = true;
    btn.dataset.state = "sending";
    btn.textContent = "PROBING...";
  }

  // Pre-flight check: is port 9021 active? Auto-initializes userland bridge if needed!
  let probe;
  try {
    probe = await probeElfLoader(true);
  } catch (err) {
    probe = { online: false, reason: err && err.message ? err.message : String(err) };
  }
  if (!probe.online) {
    writeLog(`Pre-flight probe failed: ${probe.reason}`, "error");
    if (btn) {
      btn.dataset.state = "failed";
      btn.textContent = "NOT READY";
      setTimeout(() => {
        btn.dataset.state = "idle";
        btn.textContent = "SEND";
        btn.disabled = false;
      }, 3000);
    }
    return;
  }

  if (btn) {
    btn.textContent = "SENDING...";
  }

  writeLog(`Dispatching ${payloadName} to elfldr (port 9021)...`, "info");

  try {
    let ok = false;
    let msg = "";

    // 1. Try host server API (works when hosted locally via serve.py)
    try {
      const response = await fetch("/api/send-payload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payload: payloadName })
      });
      if (response.ok) {
        const data = await response.json();
        ok = data.ok;
        msg = data.message;
      }
    } catch (_) {
      // API not available (e.g. running on GitHub Pages / static host)
    }

    // 2. If API was unavailable or running on a static host, dispatch in-browser via ROP socket
    if (!ok) {
      let bytes = window._payloadPrefetch && window._payloadPrefetch[payloadName];
      if (bytes) {
        writeLog(`Using pre-fetched ${payloadName} from memory.`, "info");
      } else {
        const elfResp = await fetch("./payloads/" + encodeURIComponent(payloadName) + "?v=" + Date.now(), { cache: "no-store" });
        if (!elfResp.ok) throw new Error("Failed to load payload file from host: HTTP " + elfResp.status);
        bytes = new Uint8Array(await elfResp.arrayBuffer());
      }
      await sendPayloadViaRop(bytes, payloadName);
      // Release the pre-fetched copy so the buffer does not linger in the JSC heap.
      if (window._payloadPrefetch && window._payloadPrefetch[payloadName]) {
        delete window._payloadPrefetch[payloadName];
      }
      ok = true;
      msg = `Sent ${payloadName} directly to 127.0.0.1:9021`;
    }

    if (ok) {
      writeLog(msg, "success");
      if (btn) {
        btn.dataset.state = "sent";
        btn.textContent = "SENT";
      }
      if (typeof window.setJbStatusLine === "function") {
        window.setJbStatusLine(`${payloadName} dispatched \u2014 ready for payloads`);
      }
    }
  } catch (err) {
    writeLog(`Payload dispatch failed: ${err.message}`, "error");
    if (btn) {
      btn.dataset.state = "failed";
      btn.textContent = "FAILED";
    }
  }

  if (btn) {
    setTimeout(() => {
      btn.dataset.state = "idle";
      btn.textContent = "SEND";
      btn.disabled = false;
    }, 3500);
  }
}

// Attach listeners to all payload send buttons
document.querySelectorAll(".btn-send").forEach((btn) => {
  btn.addEventListener("click", () => {
    const payload = btn.getAttribute("data-payload");
    if (payload) {
      dispatchPayload(payload, btn);
    }
  });
});

/* ---------- Offline Cache System (Service Worker only) ---------- */
let swRegistration = null;

function cacheLedState(state) {
  if (cacheLed) cacheLed.className = "led led-" + state;
}

async function countCachedEntries() {
  if (!("caches" in window)) return 0;
  const names = (await caches.keys()).filter((key) => key.indexOf("lonely-ps5-") === 0);
  let total = 0;
  for (const name of names) {
    const cache = await caches.open(name);
    total += (await cache.keys()).length;
  }
  return total;
}

// Wait until the worker stops adding entries, so the count is not a partial read.
async function settleCachedEntries(timeoutMs = 60000) {
  const started = Date.now();
  let last = -1;
  let stableSince = Date.now();
  for (;;) {
    const total = await countCachedEntries();
    if (total !== last) {
      last = total;
      stableSince = Date.now();
    } else if (Date.now() - stableSince > 3000) {
      return total;
    }
    if (Date.now() - started > timeoutMs) return total;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

async function initOfflineCache() {
  if (!("serviceWorker" in navigator)) {
    writeLog("Service worker unsupported on this userland. No offline cache.", "warn");
    return;
  }
  try {
    const reg = await navigator.serviceWorker.register("./sw.js");
    swRegistration = reg;
    if (reg.active) {
      const total = await countCachedEntries();
      cacheLedState("green");
      if (cacheText) cacheText.textContent = `CACHE: READY (${total} FILES)`;
    }
    reg.addEventListener("updatefound", () => {
      const worker = reg.installing;
      if (!worker) return;
      worker.addEventListener("statechange", async () => {
        if (worker.state !== "installed" || !navigator.serviceWorker.controller) return;
        const total = await settleCachedEntries();
        writeLog(`Offline cache updated: ${total} files stored. Host is ready for offline use.`, "success");
        cacheLedState("green");
        if (cacheText) cacheText.textContent = `CACHE: READY (${total} FILES)`;
      });
    });
  } catch (e) {
    console.warn("ServiceWorker registration:", e);
    writeLog(`Offline cache unavailable: ${e.message}`, "warn");
  }
}

if (cacheChip) {
  cacheChip.addEventListener("click", async () => {
    if (!("caches" in window) || !("serviceWorker" in navigator)) {
      writeLog("Browser Cache API not supported on this userland.", "error");
      return;
    }
    writeLog("Downloading offline cache...", "info");
    if (cacheText) cacheText.textContent = "CACHING...";
    cacheLedState("yellow");

    try {
      if (!swRegistration) {
        swRegistration = await navigator.serviceWorker.getRegistration("./sw.js");
      }

      const worker = swRegistration && (swRegistration.active || swRegistration.waiting);
      if (worker) {
        worker.postMessage({ type: "cache-all" });
      } else {
        // No worker yet: a fresh registration runs the install fill.
        swRegistration = await navigator.serviceWorker.register("./sw.js");
      }

      const total = await settleCachedEntries();
      if (!total) throw new Error("service worker stored no files");

      writeLog(`Offline cache complete: ${total} files stored.`, "success");
      cacheLedState("green");
      if (cacheText) cacheText.textContent = `CACHE: READY (${total} FILES)`;
    } catch (err) {
      writeLog(`Caching failed: ${err.message}`, "error");
      cacheLedState("red");
      if (cacheText) cacheText.textContent = "CACHE FAILED";
    }
  });
}

if (resetCacheBtn) {
  resetCacheBtn.addEventListener("click", async () => {
    if (resetCacheText) resetCacheText.textContent = "RESETTING...";
    if (resetCacheLed) resetCacheLed.className = "led led-yellow";
    writeLog("Clearing offline caches and service worker...", "warn");

    const hardReload = () => {
      const baseUrl = window.location.origin + window.location.pathname;
      window.location.replace(baseUrl + "?nocache=" + Date.now());
    };

    try {
      // 1. Delete every CacheStorage entry
      if ("caches" in window) {
        for (const key of await caches.keys()) {
          await caches.delete(key);
        }
      }

      // 2. Unregister every service worker, then wait until no registration is left
      if ("serviceWorker" in navigator) {
        for (const reg of await navigator.serviceWorker.getRegistrations()) {
          await reg.unregister();
        }
        const deadline = Date.now() + 3000;
        while (Date.now() < deadline) {
          const left = await navigator.serviceWorker.getRegistrations();
          if (!left.length) break;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }

      // 3. Clear storage (preserve auto-run setting)
      const autoJbPref = localStorage.getItem("lonely_auto_run");
      localStorage.clear();
      sessionStorage.clear();
      if (autoJbPref !== null) {
        localStorage.setItem("lonely_auto_run", autoJbPref);
      }

      swRegistration = null;
      if (resetCacheText) resetCacheText.textContent = "CLEARED!";
      if (resetCacheLed) resetCacheLed.className = "led led-green";
      writeLog("Cache cleared! Reloading fresh from server...", "success");

      setTimeout(() => {
        hardReload();
        // If the navigation never lands (wedged controller), force a plain reload.
        setTimeout(() => window.location.reload(), 2500);
      }, 700);
    } catch (err) {
      writeLog(`Failed to reset cache: ${err.message}`, "error");
      if (resetCacheText) resetCacheText.textContent = "RESET ERROR";
      if (resetCacheLed) resetCacheLed.className = "led led-red";
    }
  });
}

initOfflineCache();


/* ==========================================================================
   Background & Panel Glass Opacity Manager
   Allows user to edit opacity on the "square" covering the background
   ========================================================================== */
const glassToggleBtn = document.getElementById("glassToggleBtn");
const OPACITY_PRESETS = [
  { label: "20% (CRYSTAL)", panelOpacity: "0.20", bgDim: "0.10" },
  { label: "40% (BALANCED)", panelOpacity: "0.40", bgDim: "0.20" },
  { label: "65% (DEEP)", panelOpacity: "0.65", bgDim: "0.40" },
  { label: "90% (SOLID)", panelOpacity: "0.90", bgDim: "0.75" }
];

let currentOpacityIdx = 0; // Default to 20% (CRYSTAL) for crystal-clear art visibility

function applyOpacityPreset(idx, save = true) {
  currentOpacityIdx = (idx + OPACITY_PRESETS.length) % OPACITY_PRESETS.length;
  const preset = OPACITY_PRESETS[currentOpacityIdx];

  document.documentElement.style.setProperty("--panel-opacity", preset.panelOpacity);
  document.documentElement.style.setProperty("--bg-dim-opacity", preset.bgDim);
  document.documentElement.style.setProperty("--gow-panel-bg", `rgba(12, 16, 26, ${preset.panelOpacity})`);
  document.documentElement.style.setProperty("--gow-card-bg", `rgba(18, 24, 38, ${Math.min(0.92, parseFloat(preset.panelOpacity) + 0.25)})`);

  if (glassToggleBtn) {
    glassToggleBtn.textContent = `◐ GLASS: ${preset.label}`;
  }

  if (save) {
    localStorage.setItem("lonely_panel_opacity_idx_v2", String(currentOpacityIdx));
  }
}

// Load saved opacity preference (v2 defaults to 0 = 20% Crystal)
const savedOpacityIdx = localStorage.getItem("lonely_panel_opacity_idx_v2");
if (savedOpacityIdx !== null && !isNaN(parseInt(savedOpacityIdx, 10))) {
  applyOpacityPreset(parseInt(savedOpacityIdx, 10), false);
} else {
  applyOpacityPreset(0, false);
}

if (glassToggleBtn) {
  glassToggleBtn.addEventListener("click", () => {
    applyOpacityPreset(currentOpacityIdx + 1, true);
  });
}

/* ==========================================================================
   Valkyrie Forge: Custom Payload Drag & Drop / File Picker Loader
   ========================================================================== */
function initCustomPayloadDrop() {
  const dropZone = document.getElementById("customDropZone");
  const fileInput = document.getElementById("customFileInput");
  const statusEl = document.getElementById("customDropStatus");

  if (!dropZone || !fileInput) return;

  function updateStatus(text, isError = false) {
    if (statusEl) {
      statusEl.textContent = text;
      statusEl.style.color = isError ? "var(--gow-crimson-bright)" : "var(--gow-frost)";
    }
  }

  async function handleFile(file) {
    if (!file) return;
    updateStatus(`Probing ELFLDR :9021 for ${file.name}...`);
    const probe = await probeElfLoader(true);
    if (!probe.online) {
      updateStatus(`Not ready: ${probe.reason}`, true);
      writeLog(`[Valkyrie Forge] Pre-flight probe failed: ${probe.reason}`, "error");
      return;
    }

    updateStatus(`Forging ${file.name} (${Math.round(file.size / 1024)} KB)...`);
    writeLog(`[Valkyrie Forge] Reading custom payload: ${file.name}...`, "info");
    
    try {
      const arrayBuffer = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuffer);

      updateStatus(`Dispatching ${file.name} to 127.0.0.1:9021...`);
      await sendPayloadViaRop(bytes, file.name);

      updateStatus(`⚔ ${file.name} dispatched successfully!`);
      writeLog(`[Valkyrie Forge] Successfully delivered ${file.name} to ELFLDR on port 9021!`, "success");
      
      if (typeof window.setJbStatusLine === "function") {
        window.setJbStatusLine(`${file.name} dispatched \u2014 ready for payloads`);
      }
    } catch (err) {
      updateStatus(`Failed: ${err.message}`, true);
      writeLog(`[Valkyrie Forge] Payload dispatch failed: ${err.message}`, "error");
    }
  }

  dropZone.addEventListener("click", () => {
    fileInput.click();
  });

  fileInput.addEventListener("change", (e) => {
    if (e.target.files && e.target.files.length > 0) {
      handleFile(e.target.files[0]);
    }
  });

  dropZone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropZone.classList.add("drop-active");
  });

  dropZone.addEventListener("dragleave", (e) => {
    e.preventDefault();
    dropZone.classList.remove("drop-active");
  });

  dropZone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropZone.classList.remove("drop-active");
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFile(e.dataTransfer.files[0]);
    }
  });
}

initCustomPayloadDrop();

/* ==========================================================================
   Firmware Quick-Switcher / Override Helper
   ========================================================================== */
const fwChip = document.getElementById("fwChip");
if (fwChip) {
  fwChip.addEventListener("click", () => {
    const supported = ["7.00", "7.01", "7.20", "7.40", "7.60", "7.61", "8.00", "8.20", "8.40", "8.60", "9.00", "9.20", "9.40", "9.60", "10.00", "10.01", "10.20", "10.40", "10.60", "11.00", "11.20", "11.60", "12.00", "12.02", "12.20", "12.40", "12.60", "12.70", "13.00", "13.20", "13.40", "13.42", "13.60"];
    const choice = prompt(`Manual Firmware Override:\nCurrent: ${window.fw_str || "Auto"}\n\nEnter supported version (e.g. 7.61, 8.00, 10.00, or 'auto'):`);
    if (choice) {
      const clean = choice.trim().toLowerCase();
      if (clean === "auto") {
        delete window.fw_override;
        localStorage.removeItem("lonely_fw_override");
        writeLog("Firmware set to Auto-Detect.", "info");
      } else if (supported.includes(clean)) {
        window.fw_override = clean;
        localStorage.setItem("lonely_fw_override", clean);
        if (fwText) fwText.textContent = clean + " (OVERRIDE)";
        writeLog(`Firmware manually overridden to FW ${clean}.`, "success");
      } else {
        writeLog(`Unsupported firmware: ${choice}. Supported range: 7.00 - 13.60.`, "error");
      }
    }
  });

  // Restore stored override
  const storedOverride = localStorage.getItem("lonely_fw_override");
  if (storedOverride) {
    window.fw_override = storedOverride;
    if (fwText) fwText.textContent = storedOverride + " (OVERRIDE)";
  }
}
