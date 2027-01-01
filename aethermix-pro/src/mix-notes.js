/**
 * AetherMix Pro v2.7 (V27-5) — Interactive Mix Notes, Time-Stamped Client Review Comments
 * & Shareable Integrity-Checked JSON Review Pack.
 */

export const REVIEW_PACK_SCHEMA = "aethermix-review-pack/1.0";

export function formatNoteTimecode(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, "0")}:${rem.toFixed(1).padStart(4, "0")}`;
}

function fnv1a32Hex(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export class MixNotesManager {
  constructor(projectTitle = "Untitled Mix") {
    this.projectTitle = projectTitle;
    this.notes = [];
    this._seq = 1;
  }

  addNote({ timeSec = 0, author = "Engineer", category = "general", text = "", track = "Master" } = {}) {
    const cleanText = String(text).trim();
    if (!cleanText) throw new Error("Note text cannot be empty");
    const t = Math.max(0, Number(timeSec) || 0);
    const note = {
      id: `note-${this._seq++}`,
      timeSec: Number(t.toFixed(2)),
      timecode: formatNoteTimecode(t),
      author: String(author || "Engineer").trim(),
      category: String(category || "general").trim().toLowerCase(),
      track: String(track || "Master").trim(),
      text: cleanText,
      resolved: false,
      createdAt: new Date().toISOString()
    };
    this.notes.push(note);
    this.notes.sort((a, b) => a.timeSec - b.timeSec);
    return note;
  }

  resolveNote(id, resolved = true) {
    const n = this.notes.find((x) => x.id === id);
    if (!n) return false;
    n.resolved = Boolean(resolved);
    return true;
  }

  deleteNote(id) {
    const idx = this.notes.findIndex((x) => x.id === id);
    if (idx < 0) return false;
    this.notes.splice(idx, 1);
    return true;
  }

  listNotes({ category, resolved, search } = {}) {
    return this.notes.filter((n) => {
      if (category && n.category !== String(category).toLowerCase()) return false;
      if (typeof resolved === "boolean" && n.resolved !== resolved) return false;
      if (search && !n.text.toLowerCase().includes(String(search).toLowerCase())) return false;
      return true;
    });
  }

  exportReviewPack({ version = "v2.7.0", mixMetadata = {} } = {}) {
    const canonicalNotes = this.notes.map((n) => ({
      id: n.id,
      timeSec: n.timeSec,
      timecode: n.timecode,
      author: n.author,
      category: n.category,
      track: n.track,
      text: n.text,
      resolved: n.resolved,
      createdAt: n.createdAt
    }));
    const checksumHex = fnv1a32Hex(JSON.stringify(canonicalNotes));
    const pack = {
      schema: REVIEW_PACK_SCHEMA,
      projectTitle: this.projectTitle,
      version,
      exportedAt: new Date().toISOString(),
      mixMetadata,
      summary: {
        total: canonicalNotes.length,
        open: canonicalNotes.filter((n) => !n.resolved).length,
        resolved: canonicalNotes.filter((n) => n.resolved).length
      },
      checksumHex,
      notes: canonicalNotes
    };
    return JSON.stringify(pack, null, 2);
  }

  importReviewPack(jsonStr, { merge = false } = {}) {
    let pack;
    try { pack = typeof jsonStr === "string" ? JSON.parse(jsonStr) : jsonStr; }
    catch { throw new Error("Invalid JSON review pack"); }
    if (!pack || pack.schema !== REVIEW_PACK_SCHEMA || !Array.isArray(pack.notes)) {
      throw new Error("Unsupported review pack schema");
    }
    const expected = fnv1a32Hex(JSON.stringify(pack.notes));
    if (pack.checksumHex !== expected) {
      throw new Error(`Review pack checksum mismatch (expected ${expected}, got ${pack.checksumHex})`);
    }
    if (!merge) {
      this.notes = [];
      if (pack.projectTitle) this.projectTitle = pack.projectTitle;
    }
    for (const n of pack.notes) {
      this.notes.push({
        id: n.id || `note-${this._seq++}`,
        timeSec: Math.max(0, Number(n.timeSec) || 0),
        timecode: n.timecode || formatNoteTimecode(n.timeSec),
        author: String(n.author || "Client"),
        category: String(n.category || "general"),
        track: String(n.track || "Master"),
        text: String(n.text || ""),
        resolved: Boolean(n.resolved),
        createdAt: n.createdAt || new Date().toISOString()
      });
    }
    this.notes.sort((a, b) => a.timeSec - b.timeSec);
    return { importedCount: pack.notes.length, totalCount: this.notes.length };
  }
}
