/**
 * AetherMix Pro — Robustness Helpers (v1.3 platform)
 *
 *  - Global error boundary: uncaught errors and promise rejections show a non-fatal toast
 *  - AudioContext resume on the first user gesture (and whenever it gets suspended)
 *  - Storage quota-exceeded detection with a clear message
 *  - Keyboard shortcut help overlay ("?")
 *  - Toast stack used by the platform features (errors, updates, export progress)
 */

const TOAST_ROOT_ID = "platformToastRoot";

function toastRoot() {
  let root = document.getElementById(TOAST_ROOT_ID);
  if (!root) {
    root = document.createElement("div");
    root.id = TOAST_ROOT_ID;
    root.setAttribute("aria-live", "polite");
    document.body.appendChild(root);
  }
  return root;
}

/**
 * Show a toast.
 * @param {string} message
 * @param {{ kind?: "info"|"warn"|"error"|"success", timeout?: number, actionLabel?: string, onAction?: () => void, id?: string }} [opts]
 */
export function showToast(message, opts = {}) {
  const root = toastRoot();
  if (opts.id) {
    const existing = root.querySelector('[data-toast-id="' + opts.id + '"]');
    if (existing) existing.remove();
  }
  const el = document.createElement("div");
  el.className = "platform-toast " + (opts.kind || "info");
  if (opts.id) el.dataset.toastId = opts.id;
  const text = document.createElement("span");
  text.className = "platform-toast-text";
  text.textContent = message;
  el.appendChild(text);
  if (opts.actionLabel && typeof opts.onAction === "function") {
    const btn = document.createElement("button");
    btn.className = "platform-toast-action";
    btn.textContent = opts.actionLabel;
    btn.addEventListener("click", () => { opts.onAction(); el.remove(); });
    el.appendChild(btn);
  }
  const close = document.createElement("button");
  close.className = "platform-toast-close";
  close.setAttribute("aria-label", "Dismiss");
  close.innerHTML = "&times;";
  close.addEventListener("click", () => el.remove());
  el.appendChild(close);
  root.appendChild(el);
  const timeout = opts.timeout ?? (opts.kind === "error" ? 9000 : 5000);
  if (timeout > 0) setTimeout(() => el.remove(), timeout);
  while (root.children.length > 5) root.firstElementChild.remove();
  return el;
}

export function isQuotaError(err) {
  if (!err) return false;
  const name = err.name || "";
  return name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED" || err.code === 22 || /quota/i.test(err.message || "");
}

export const QUOTA_MESSAGE = "Browser storage is full. Delete unused saved sessions (Sessions > Delete) or export your session as JSON to free space. Your current work is still in memory.";

/** Install the global error boundary. Repeated identical errors are collapsed. */
export function installErrorBoundary() {
  const recent = new Map();
  const report = (err, origin) => {
    const quota = isQuotaError(err);
    const msg = quota ? QUOTA_MESSAGE : ((err && err.message) || String(err || "Unknown error"));
    const key = origin + ":" + msg;
    const now = Date.now();
    if (recent.has(key) && now - recent.get(key) < 8000) return;
    recent.set(key, now);
    console.warn("AetherMix recovered from " + origin + ":", err);
    showToast((quota ? "" : "Something went wrong (recovered): ") + msg, { kind: quota ? "warn" : "error", id: quota ? "quota" : undefined });
  };
  window.addEventListener("error", (ev) => {
    if (ev.target && ev.target !== window && (ev.target.src || ev.target.href)) return; // resource load errors
    report(ev.error || ev.message, "error");
  });
  window.addEventListener("unhandledrejection", (ev) => {
    report(ev.reason, "promise");
    ev.preventDefault();
  });
  return report;
}

/**
 * Watch IndexedDB writes for quota failures that the app catches internally (autosave), by
 * observing request errors on the sessions store.
 */
export function installQuotaWatcher() {
  if (typeof IDBObjectStore === "undefined") return;
  const wrap = (method) => {
    const orig = IDBObjectStore.prototype[method];
    if (typeof orig !== "function") return;
    IDBObjectStore.prototype[method] = function (...args) {
      const req = orig.apply(this, args);
      try {
        req.addEventListener("error", () => {
          if (isQuotaError(req.error)) showToast(QUOTA_MESSAGE, { kind: "warn", id: "quota", timeout: 12000 });
        });
      } catch {}
      return req;
    };
  };
  wrap("put");
  wrap("add");
}

/** Resume a suspended AudioContext on user gestures (autoplay policy). */
export function installAudioResumeOnGesture(getContext) {
  let notified = false;
  const resume = async () => {
    const ctx = getContext();
    if (!ctx || ctx.state !== "suspended") return;
    try {
      await ctx.resume();
      if (!notified && ctx.state === "running") {
        notified = true;
      }
    } catch {}
  };
  for (const type of ["pointerdown", "keydown", "touchend"]) {
    window.addEventListener(type, resume, { capture: true, passive: true });
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) resume(); });
  return resume;
}

export const SHORTCUTS = [
  ["Space", "Play / pause (when focus is not in a control)"],
  ["Ctrl/Cmd + Z", "Undo"],
  ["Ctrl/Cmd + Shift + Z, Ctrl + Y", "Redo"],
  ["?", "Show / hide this shortcut help"],
  ["Esc", "Close dialogs and overlays"],
  ["Drag & drop audio", "Add tracks anywhere on the page"],
  ["Drop IR on reverb", "Load a custom impulse response into a reverb target"]
];

/** Keyboard shortcut help overlay toggled with "?". */
export function installShortcutHelp() {
  let overlay = null;
  const close = () => { if (overlay) { overlay.remove(); overlay = null; } };
  const open = () => {
    if (overlay) return close();
    overlay = document.createElement("div");
    overlay.className = "platform-overlay";
    overlay.id = "shortcutHelpOverlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "Keyboard shortcuts");
    const rows = SHORTCUTS.map(([k, d]) => "<tr><td><kbd>" + k.replace(/</g, "&lt;") + "</kbd></td><td>" + d + "</td></tr>").join("");
    overlay.innerHTML = '<div class="platform-dialog"><div class="platform-dialog-head"><h2>Keyboard Shortcuts</h2><button class="platform-toast-close" aria-label="Close">&times;</button></div><table class="shortcut-table">' + rows + "</table></div>";
    overlay.addEventListener("click", (e) => { if (e.target === overlay || e.target.closest(".platform-toast-close")) close(); });
    document.body.appendChild(overlay);
  };
  window.addEventListener("keydown", (e) => {
    const t = e.target;
    const typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
    if (e.key === "?" && !typing && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      open();
    } else if (e.key === "Escape" && overlay) {
      close();
    }
  });
  return { open, close, isOpen: () => Boolean(overlay) };
}
