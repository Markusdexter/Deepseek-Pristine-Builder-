/**
 * AetherMix Pro v2.5 (V25-5) — Project Stems Auto-Coloring, Track Grouping Presets & Cue-Marker Export
 * Supports CSV, Reaper (.csv marker table), and Pro Tools (.txt session text) cue-marker exports.
 */

export const STEM_ROLE_PALETTE = Object.freeze({
  Drums:   { color: "#ff6b6b", pattern: /\b(kick|bd|snare|sd|hat|hh|hihat|tom|cym|oh|overhead|drum|perc|clap|shaker|rim)\b/i },
  Bass:    { color: "#845ef7", pattern: /\b(bass|sub|808|lowend|reese)\b/i },
  Vocals:  { color: "#339af0", pattern: /\b(vox|vocal|bgv|backing|choir|harmony|adlib|rap|spoken|singer)\b/i },
  Guitars: { color: "#ff922b", pattern: /\b(gtr|guitar|acoustic|elec|strat|tele|riff|strum)\b/i },
  Keys:    { color: "#20c997", pattern: /\b(key|keys|piano|rhodes|wurl|organ|synth|pad|arp|pluck|bell|strings|brass|woodwind)\b/i },
  FX:      { color: "#fcc419", pattern: /\b(fx|sfx|riser|sweep|impact|rev|reverb|delay|aux|send|return|ambience)\b/i },
  Other:   { color: "#868e96", pattern: /.*/ }
});

export const TRACK_GROUP_PRESETS = Object.freeze({
  "pop-rock": {
    name: "Pop / Rock",
    map: { Drums: "Drum Bus", Bass: "Bass Bus", Guitars: "Guitar Bus", Keys: "Keys Bus", Vocals: "Vocal Bus", FX: "FX Return", Other: "Music Bus" }
  },
  "electronic": {
    name: "Electronic / Club",
    map: { Drums: "Kick/Sub Bus", Bass: "Kick/Sub Bus", Keys: "Synths/Leads", Guitars: "Synths/Leads", Vocals: "Vocals", FX: "FX/Transitions", Other: "Percussion" }
  },
  "orchestral": {
    name: "Orchestral / Film",
    map: { Keys: "Strings/Winds", Drums: "Percussion", Bass: "Low Brass/Bass", Vocals: "Choir/Solo", Guitars: "Plucked", FX: "Sound Design", Other: "Ensemble" }
  }
});

export function classifyStemRole(trackName = "") {
  const name = String(trackName || "");
  for (const [role, def] of Object.entries(STEM_ROLE_PALETTE)) {
    if (role !== "Other" && def.pattern.test(name)) return { role, color: def.color };
  }
  return { role: "Other", color: STEM_ROLE_PALETTE.Other.color };
}

export function autoColorTracks(tracks = []) {
  return (tracks || []).map((t) => {
    const { role, color } = classifyStemRole(t?.name);
    return { name: String(t?.name || "Track"), role, color };
  });
}

export function applyGroupingPreset(tracks = [], presetId = "pop-rock") {
  const preset = TRACK_GROUP_PRESETS[presetId];
  if (!preset) throw new RangeError("Unknown grouping preset: " + presetId);
  const groups = {};
  const assignments = [];
  for (const t of tracks || []) {
    const { role, color } = classifyStemRole(t?.name);
    const groupName = preset.map[role] || "Other";
    if (!groups[groupName]) groups[groupName] = [];
    groups[groupName].push(String(t?.name || "Track"));
    assignments.push({ name: String(t?.name || "Track"), role, color, group: groupName });
  }
  return { preset: presetId, presetName: preset.name, groups, assignments };
}

function fmtTimecode(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const whole = Math.floor(rem);
  const ms = Math.round((rem - whole) * 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(whole).padStart(2, "0")}.${String(ms).padStart(3, "0")}`;
}

function fmtReaperTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  const rem = (s % 60).toFixed(3).padStart(6, "0");
  return `${m}:${rem}`;
}

function csvEscape(v) {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function exportMarkersCsv(markers = []) {
  const rows = ["#,Name,TimeSec,Timecode,Color"];
  markers.forEach((m, i) => {
    const t = Math.max(0, Number(m.timeSec ?? m.time) || 0);
    rows.push([i + 1, csvEscape(m.name || `Marker ${i + 1}`), t.toFixed(3), fmtTimecode(t), m.color || ""].join(","));
  });
  return rows.join("\n") + "\n";
}

export function exportMarkersReaper(markers = []) {
  const rows = ["#,Name,Start,End,Length,Color"];
  markers.forEach((m, i) => {
    const t = Math.max(0, Number(m.timeSec ?? m.time) || 0);
    rows.push([`M${i + 1}`, csvEscape(m.name || `Marker ${i + 1}`), fmtReaperTime(t), "", "", m.color || ""].join(","));
  });
  return rows.join("\n") + "\n";
}

export function exportMarkersProTools(markers = [], sampleRate = 48000) {
  const lines = [
    "M A R K E R S   L I S T I N G",
    "#\tLOCATION\tTIME REFERENCE\tUNITS\tNAME\tCOMMENTS"
  ];
  markers.forEach((m, i) => {
    const t = Math.max(0, Number(m.timeSec ?? m.time) || 0);
    const samples = Math.round(t * sampleRate);
    lines.push([i + 1, fmtTimecode(t), samples, "Samples", String(m.name || `Marker ${i + 1}`), String(m.comment || "")].join("\t"));
  });
  return lines.join("\n") + "\n";
}
