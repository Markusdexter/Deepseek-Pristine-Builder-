/**
 * AetherMix Pro — Undo / Redo History Manager
 *
 * Hybrid command + snapshot design:
 *  - Snapshot entries capture the full serializable session state before and after a
 *    logical action (preset load, assistant "Apply", track add/remove, demo session).
 *    Restoring is idempotent, so undo/redo is robust even if UI code paths change.
 *  - Optional command entries ({ undo(), redo() }) are supported for callers that prefer
 *    explicit inverse operations.
 *  - Gesture coalescing: continuous controls (slider drags) call beginGesture() on
 *    pointerdown/focus and endGesture() on pointerup/change, producing ONE undo step.
 *
 * The manager is DOM-free apart from an optional keyboard binding helper, so it can be
 * unit-tested in Node.
 */

/**
 * Deep clone a JSON-serializable value.
 * @template T
 * @param {T} value
 * @returns {T}
 */
export function deepClone(value) {
  if (value === undefined || value === null) return value;
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

/**
 * Structural equality for JSON-serializable values.
 * @param {*} a
 * @param {*} b
 * @returns {boolean}
 */
export function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (typeof a !== "object") return Number.isNaN(a) && Number.isNaN(b);
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    if (!deepEqual(a[k], b[k])) return false;
  }
  return true;
}

/**
 * @typedef {object} SnapshotEntry
 * @property {"snapshot"} kind
 * @property {string} label
 * @property {*} before
 * @property {*} after
 * @property {number} time
 *
 * @typedef {object} CommandEntry
 * @property {"command"} kind
 * @property {string} label
 * @property {() => void} undo
 * @property {() => void} redo
 * @property {number} time
 */

export class HistoryManager {
  /**
   * @param {object} opts
   * @param {() => *} opts.capture   Returns a serializable snapshot of current state.
   * @param {(state: *) => void} opts.restore  Applies a snapshot to the application.
   * @param {number} [opts.limit=150]  Maximum undo depth.
   * @param {(info: object) => void} [opts.onChange]  Notified after any stack change.
   */
  constructor({ capture, restore, limit = 150, onChange } = {}) {
    if (typeof capture !== "function" || typeof restore !== "function") {
      throw new TypeError("HistoryManager requires capture() and restore() functions.");
    }
    this.capture = capture;
    this.restore = restore;
    this.limit = Math.max(1, limit | 0);
    /** @type {(SnapshotEntry | CommandEntry)[]} */
    this.undoStack = [];
    /** @type {(SnapshotEntry | CommandEntry)[]} */
    this.redoStack = [];
    this._gesture = null;
    this._restoring = false;
    this._listeners = new Set();
    if (typeof onChange === "function") this._listeners.add(onChange);
    /** Transactions group several commits into one undo step. */
    this._transaction = null;
  }

  /** @param {(info: object) => void} fn */
  onChange(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _emit(event = "change") {
    const info = {
      event,
      canUndo: this.canUndo(),
      canRedo: this.canRedo(),
      undoLabel: this.undoLabel(),
      redoLabel: this.redoLabel(),
      depth: this.undoStack.length
    };
    for (const fn of this._listeners) {
      try { fn(info); } catch (err) { console.error("History listener error", err); }
    }
  }

  _push(entry) {
    if (this._transaction) {
      this._transaction.entries.push(entry);
      return;
    }
    this.undoStack.push(entry);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack.length = 0;
    this._emit("push");
  }

  /**
   * Record a snapshot transition explicitly.
   * @param {string} label
   * @param {*} before
   * @param {*} after
   * @returns {boolean} true if recorded (states differed)
   */
  recordSnapshot(label, before, after) {
    if (this._restoring) return false;
    if (deepEqual(before, after)) return false;
    this._push({ kind: "snapshot", label, before: deepClone(before), after: deepClone(after), time: Date.now() });
    return true;
  }

  /**
   * Run a mutation and record it as one undoable snapshot step.
   * @template T
   * @param {string} label
   * @param {() => T} mutate
   * @returns {T}
   */
  commit(label, mutate) {
    if (this._restoring) return mutate();
    // Close any dangling gesture first so ordering stays correct.
    if (this._gesture) this.endGesture();
    const before = deepClone(this.capture());
    const result = mutate();
    const after = this.capture();
    this.recordSnapshot(label, before, after);
    return result;
  }

  /**
   * Push an explicit command with inverse operations.
   * The command is assumed to have ALREADY been executed.
   * @param {{ label: string, undo: () => void, redo: () => void }} cmd
   */
  pushCommand(cmd) {
    if (!cmd || typeof cmd.undo !== "function" || typeof cmd.redo !== "function") {
      throw new TypeError("Command requires undo() and redo().");
    }
    this._push({ kind: "command", label: cmd.label || "Edit", undo: cmd.undo, redo: cmd.redo, time: Date.now() });
  }

  /**
   * Begin a coalesced gesture (e.g. slider drag). Safe to call repeatedly;
   * only the first call captures the "before" state.
   * @param {string} label
   */
  beginGesture(label = "Adjust parameter") {
    if (this._restoring || this._gesture) return;
    this._gesture = { label, before: deepClone(this.capture()) };
  }

  /**
   * End the current gesture and record it if anything changed.
   * @returns {boolean}
   */
  endGesture() {
    if (!this._gesture) return false;
    const g = this._gesture;
    this._gesture = null;
    return this.recordSnapshot(g.label, g.before, this.capture());
  }

  /** Discard the current gesture without recording. */
  cancelGesture() {
    this._gesture = null;
  }

  get inGesture() {
    return this._gesture !== null;
  }

  /**
   * Group multiple commits into a single undo step.
   * @param {string} label
   * @param {() => void} fn
   */
  transaction(label, fn) {
    if (this._transaction) { fn(); return; }
    if (this._gesture) this.endGesture();
    this._transaction = { label, entries: [] };
    try {
      fn();
    } finally {
      const t = this._transaction;
      this._transaction = null;
      if (t.entries.length > 0) {
        this._push({
          kind: "command",
          label,
          undo: () => { for (let i = t.entries.length - 1; i >= 0; i--) this._applyUndo(t.entries[i]); },
          redo: () => { for (const e of t.entries) this._applyRedo(e); },
          time: Date.now()
        });
      }
    }
  }

  _applyUndo(entry) {
    if (entry.kind === "snapshot") this.restore(deepClone(entry.before));
    else entry.undo();
  }

  _applyRedo(entry) {
    if (entry.kind === "snapshot") this.restore(deepClone(entry.after));
    else entry.redo();
  }

  canUndo() { return this.undoStack.length > 0; }
  canRedo() { return this.redoStack.length > 0; }
  undoLabel() { const e = this.undoStack[this.undoStack.length - 1]; return e ? e.label : ""; }
  redoLabel() { const e = this.redoStack[this.redoStack.length - 1]; return e ? e.label : ""; }

  /** @returns {boolean} true if an undo was performed */
  undo() {
    if (this._gesture) this.endGesture();
    const entry = this.undoStack.pop();
    if (!entry) return false;
    this._restoring = true;
    try {
      this._applyUndo(entry);
    } catch (err) {
      console.error("Undo failed:", err);
    } finally {
      this._restoring = false;
    }
    this.redoStack.push(entry);
    this._emit("undo");
    return true;
  }

  /** @returns {boolean} true if a redo was performed */
  redo() {
    const entry = this.redoStack.pop();
    if (!entry) return false;
    this._restoring = true;
    try {
      this._applyRedo(entry);
    } catch (err) {
      console.error("Redo failed:", err);
    } finally {
      this._restoring = false;
    }
    this.undoStack.push(entry);
    this._emit("redo");
    return true;
  }

  clear() {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this._gesture = null;
    this._emit("clear");
  }

  /** @returns {{ undo: string[], redo: string[] }} Labels for debugging / history panels. */
  list() {
    return {
      undo: this.undoStack.map((e) => e.label),
      redo: this.redoStack.map((e) => e.label)
    };
  }
}

/**
 * Bind Ctrl/Cmd+Z (undo), Ctrl/Cmd+Shift+Z and Ctrl+Y (redo) on a target.
 * Text inputs keep their native editing undo.
 * @param {HistoryManager} history
 * @param {EventTarget} [target]
 * @param {{ onUndo?: () => void, onRedo?: () => void }} [hooks]
 * @returns {() => void} unbind
 */
export function bindHistoryKeyboard(history, target = window, hooks = {}) {
  const handler = (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod || e.altKey) return;
    const tag = (e.target && e.target.tagName) || "";
    const isText = tag === "TEXTAREA" || (tag === "INPUT" && /^(text|search|number)$/i.test(e.target.type || "text"));
    if (isText) return;
    const key = (e.key || "").toLowerCase();
    if (key === "z" && !e.shiftKey) {
      e.preventDefault();
      if (history.undo() && hooks.onUndo) hooks.onUndo();
    } else if ((key === "z" && e.shiftKey) || key === "y") {
      e.preventDefault();
      if (history.redo() && hooks.onRedo) hooks.onRedo();
    }
  };
  target.addEventListener("keydown", handler);
  return () => target.removeEventListener("keydown", handler);
}

/**
 * Attach gesture tracking to a container: any range/checkbox/select interaction
 * inside it becomes one coalesced undo step per drag or click.
 * @param {HistoryManager} history
 * @param {HTMLElement} container
 * @param {(el: HTMLElement) => string} [labelFor]
 */
export function bindGestureTracking(history, container, labelFor) {
  const describe = (el) => {
    if (labelFor) return labelFor(el);
    const row = el.closest && el.closest(".ctrl-row, .band-card, .track-strip");
    const lab = row && row.querySelector("label, .track-name, .band-head span");
    const text = lab ? lab.textContent.replace(/\s+/g, " ").trim().slice(0, 40) : "";
    return text ? `Adjust ${text}` : "Adjust parameter";
  };
  const isControl = (el) => el && (el.tagName === "INPUT" || el.tagName === "SELECT" || el.tagName === "BUTTON");
  container.addEventListener("pointerdown", (e) => {
    if (isControl(e.target)) history.beginGesture(describe(e.target));
  }, true);
  container.addEventListener("focusin", (e) => {
    if (isControl(e.target)) history.beginGesture(describe(e.target));
  }, true);
  const end = () => { if (history.inGesture) history.endGesture(); };
  window.addEventListener("pointerup", end, true);
  window.addEventListener("pointercancel", end, true);
  container.addEventListener("focusout", end, true);
  // Keyboard adjustments on sliders (arrow keys)
  container.addEventListener("keyup", (e) => {
    if (isControl(e.target) && history.inGesture) history.endGesture();
  }, true);
}
