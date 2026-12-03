# Lonely-host (PS5 Relapse Exploit Host)

**Supported Firmware:** PS5 7.00 – 13.60  
**Live Host:** `https://lonely-host.duckdns.org/ps5/`

Lonely-host is a stabilized, theme-isolated PlayStation 5 (Prospero / FreeBSD) WebKit and kernel exploit host built on the Relapse exploit chain. It is engineered to eliminate the page freezes, main-thread stalls, and console force-shutdowns common in upstream hosts, achieving a near-100% execution success rate.

---

## Engineering Highlights

### 1. Client-Side Stability & WebKit Execution Flow
- **Main-Thread & Heap Stability:** Upstream hosts frequently locked up PS5 WebKit due to uncoordinated DOM reflows, heavy synchronous scripts, and race conditions during JavaScriptCore (JSC) heap setup.
- **Refactored Execution Pipeline:** The client-side execution flow (`ps5/src/main.js`, `ps5/src/webkit.js`, `ps5/src/kexp.js`, `ps5/src/site.js`) was stabilized to prevent UI blocking during heap spraying and `aio_multi_wait` UAF races, virtually eliminating browser freezes and console panics.
- **Offline Caching:** Uses `ps5/cache.manifest` and `ps5/sw.js` with versioned cache invalidation so payload updates and UI fixes propagate cleanly without stale asset conflicts.

### 2. Decoupled Custom Theme Architecture
- **UI/Logic Isolation:** Custom visual themes—including the **God of War Ragnarok Edition** (`ps5/index.html`) and **GTA** themes—are strictly decoupled from the core exploit and payload dispatch scripts.
- **Zero-Risk Styling:** Glassmorphism opacity presets, Norse runic animations, and responsive Armory layouts operate purely in the presentation layer so minor UI tweaks never compromise kernel exploit reliability.

### 3. Multi-Model AI-Assisted Workflow
- Engineered using structured multi-model workflows in **Antigravity**, pairing high-throughput Gemini models for broad refactoring and layout architecture with Claude Sonnet for targeted debugging and edge-case verification.

---

## Repository Structure

```text
Lonely-host/
├── index.html              # Root landing hub
├── serve.py                # Local Python HTTP server for testing
├── CLAUDE.md               # Architectural rules & constraints for AI coding agents
├── README.md               # Project documentation
└── ps5/
    ├── index.html          # God of War Edition PS5 exploit UI & Armory
    ├── cache.manifest      # Offline AppCache manifest
    ├── sw.js               # Service Worker for offline caching
    ├── offsets/            # Firmware-specific kernel & WebKit offset maps
    ├── payloads/           # Staged ELF/BIN payloads (nexHEN, kstuff, etc.)
    └── src/
        ├── main.js         # Exploit entry point & orchestration
        ├── webkit.js       # JSC info-leak & typedarray corruption
        ├── kexp.js         # Kernel UAF race & arbitrary R/W setup
        ├── rop.js          # Return-Oriented Programming chain builder
        ├── firmware.js     # Dynamic PS5 firmware detection
        └── site.js         # UI status hooks & payload dispatch
```

---

## Hosting & Usage

### Local Testing
Run the included Python server from the repository root:
```bash
python serve.py
```
Navigate to `http://<HOST_IP>:<PORT>/ps5/` on your PS5 browser.

### Payload Execution
1. Open the host and click **RUN EXPLOIT** (or enable **AUTO-RUN ON LOAD**).
2. Once the kernel exploit completes, the resident ELF loader listens on **port `9021`**.
3. Dispatch staged payloads (`nexHEN`, `kstuff`, etc.) directly from the **Armory** or send custom ELFs via Netcat:
   ```bash
   nc <PS5_IP> 9021 < payload.elf
   ```

---

## Credits & Acknowledgments
- **Sonic_Iso**: Kernel Exploit
- **Jordy**: WebKit Exploit and Kernel Bug
- **ntfargo**: Exploit Dev
- **ufm42**: Exploit Dev
- **Dr. Yenyen**: Testing
- **Community & Research:** TheFlow, SlidyBat, Flatz, cow, nhk, bollarz, Sleirsgoevy, EchoStretch, EarthOnion, SiSTRo, John Törnblom, Al Azif.

---

## Disclaimer
This project is intended for **educational and security research purposes only**. It does not endorse piracy, unauthorized access, or misuse of commercial devices. Use it only on devices you own or are authorized to test, and comply with applicable laws and regulations.

The software is provided as-is, without warranty. You assume all risks of using it, including system instability or data loss. The maintainers accept no liability for resulting damage.
