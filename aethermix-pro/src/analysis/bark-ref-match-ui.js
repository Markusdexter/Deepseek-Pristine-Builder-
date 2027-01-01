/**
 * AetherMix Pro v2.1 (V21-4) — Reference-Track Bark Spectral Matching
 * & Loudness-Normalized Blind A/B Test Mode UI.
 */

import { engine } from "../ui.js";
import { computeBarkSpectralMatch, BlindABSession, BlindABTransportAdapter } from "./bark-ref-match.js";

const $ = (id) => document.getElementById(id);

function mountBarkRefBlindPanel() {
  if ($("v21BarkRefBlindPanel")) return;
  const host = document.querySelector(".main-col");
  if (!host) return;

  const sec = document.createElement("section");
  sec.className = "panel";
  sec.id = "v21BarkRefBlindPanel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Reference Bark Spectral Matching and Loudness-Normalized Blind A/B Test");
  sec.innerHTML = [
    '<div class="panel-header">',
    '  <h2>Reference Bark Spectral Match &amp; Blind A/B Test (v2.1)</h2>',
    '  <span class="muted-label">Level-Invariant 24-Band Bark Match &bull; Loudness-Matched Blind A/B</span>',
    '</div>',
    '<div style="display:flex; flex-wrap:wrap; align-items:center; gap:8px; font-size:12px;">',
    '  <button id="btnV21BarkRefMatch" class="primary">Compute Bark Match (Mix vs Track 2 Ref)</button>',
    '  <button id="btnV21BlindStart">Start Blind A/B Round</button>',
    '  <button id="btnV21BlindA">Audition Slot A</button>',
    '  <button id="btnV21BlindB">Audition Slot B</button>',
    '  <button id="btnV21BlindVoteA">Prefer A &amp; Reveal</button>',
    '  <button id="btnV21BlindVoteB">Prefer B &amp; Reveal</button>',
    '</div>',
    '<div id="v21BarkRefMoves" class="muted-label" style="margin-top:6px; font-family:ui-monospace, monospace;"></div>',
    '<div id="v21BlindStatus" class="muted-label" role="status" aria-live="polite" style="margin-top:4px;">Ready for Bark spectral matching or blind A/B evaluation.</div>',
  ].join("\n");
  host.appendChild(sec);

  const session = new BlindABSession({ mixLufs: -14, refLufs: -14, seed: 2027 });
  const setStatus = (msg) => { const el = $("v21BlindStatus"); if (el) el.textContent = msg; };

  async function runBarkRefMatch(refOverride = null) {
    const mixBuf = await engine.renderOffline();
    const refBuf = refOverride || engine.tracks?.[1]?.buffer || mixBuf;
    const match = computeBarkSpectralMatch(mixBuf, refBuf, { amount: 0.7, maxMoveDb: 6 });
    session.mixLufs = match.mixLufs;
    session.refLufs = match.refLufs;
    session.refTrimDb = match.refTrimDb;
    const movesEl = $("v21BarkRefMoves");
    if (movesEl) {
      movesEl.textContent = match.eqBands.map((b) => `${b.label} (${b.freqHz}Hz): ${b.gainDb >= 0 ? "+" : ""}${b.gainDb} dB`).join(" | ");
    }
    setStatus(`Bark match ready: Mix ${match.mixLufs} LUFS vs Ref ${match.refLufs} LUFS (auto trim ${match.refTrimDb >= 0 ? "+" : ""}${match.refTrimDb} dB).`);
    return match;
  }

  function startRound() {
    const r = session.startRound();
    setStatus(`Blind Round #${r.roundNumber} started (hidden A/B assignment, trim ${session.refTrimDb} dB). Active: Slot ${r.activeSlot}.`);
    return r;
  }

  function vote(slot) {
    const rec = session.submitGuess({ preferredSlot: slot, mixSlotGuess: slot });
    const sum = session.getSummary();
    setStatus(`Round #${rec.round} revealed: Slot ${slot} was ${rec.preferredSource.toUpperCase()} (Mix ${sum.mixPreferred}/${sum.rounds}, p=${sum.pValue}).`);
    return { rec, sum };
  }

  $("btnV21BarkRefMatch")?.addEventListener("click", () => { runBarkRefMatch().catch((e) => setStatus("Error: " + e.message)); });
  $("btnV21BlindStart")?.addEventListener("click", startRound);
  $("btnV21BlindA")?.addEventListener("click", () => { session.selectSlot("A"); setStatus("Blind A/B: Auditioning Slot A (loudness-matched)."); });
  $("btnV21BlindB")?.addEventListener("click", () => { session.selectSlot("B"); setStatus("Blind A/B: Auditioning Slot B (loudness-matched)."); });
  $("btnV21BlindVoteA")?.addEventListener("click", () => vote("A"));
  $("btnV21BlindVoteB")?.addEventListener("click", () => vote("B"));

  const apiObj = {
    session,
    runBarkRefMatch,
    startRound,
    vote,
  };
  const expose = () => {
    if (!window.AetherMix) return false;
    window.AetherMix.barkRefBlind = apiObj;
    mountReferenceBlindTransport();
    return true;
  };
  if (!expose()) {
    const t = setInterval(() => { if (expose()) clearInterval(t); }, 100);
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => setTimeout(mountBarkRefBlindPanel, 0));
} else {
  setTimeout(mountBarkRefBlindPanel, 0);
}


function mountReferenceBlindTransport() {
  const refPanel = document.getElementById("referencePanel");
  if (!refPanel || document.getElementById("v22RefBlindWrap")) return;
  const wrap = document.createElement("div");
  wrap.id = "v22RefBlindWrap";
  wrap.style.cssText = "margin-top:8px;padding-top:8px;border-top:1px solid #1e293b;";
  wrap.innerHTML = [
    '<div class="muted-label" style="margin-bottom:4px;color:#38bdf8;">Blind A/B Live Transport (v2.2)</div>',
    '<div class="tool-group">',
    '  <button id="btnRefBlindStart">Start Blind</button>',
    '  <button id="btnRefBlindA">Slot A</button>',
    '  <button id="btnRefBlindB">Slot B</button>',
    '  <button id="btnRefBlindReveal">Reveal</button>',
    '</div>',
    '<div id="refBlindTransportStatus" class="muted-label" role="status" aria-live="polite" style="margin-top:4px;">Idle (real-time dual-buffer A/B ready).</div>',
  ].join("\n");
  refPanel.appendChild(wrap);

  let adapter = null;
  const getAdapter = () => {
    if (!adapter) adapter = new BlindABTransportAdapter(window.AetherMix?.reference || null, { seed: 2027 });
    else if (!adapter.ref && window.AetherMix?.reference) adapter.ref = window.AetherMix.reference;
    return adapter;
  };
  const setS = (m) => { const el = document.getElementById("refBlindTransportStatus"); if (el) el.textContent = m; };

  document.getElementById("btnRefBlindStart")?.addEventListener("click", () => {
    const a = getAdapter();
    const r = a.startBlindRound();
    setS(`Blind Round #${r.roundNumber} live (loudness-matched): monitoring Slot ${r.activeSlot}.`);
  });
  document.getElementById("btnRefBlindA")?.addEventListener("click", () => {
    getAdapter().auditionSlot("A");
    setS("Blind live transport: monitoring Slot A.");
  });
  document.getElementById("btnRefBlindB")?.addEventListener("click", () => {
    getAdapter().auditionSlot("B");
    setS("Blind live transport: monitoring Slot B.");
  });
  document.getElementById("btnRefBlindReveal")?.addEventListener("click", () => {
    const a = getAdapter();
    const { record, summary } = a.revealAndVote(a.session.activeSlot);
    setS(`Revealed: Slot ${record.preferredSlot} was ${record.preferredSource.toUpperCase()} (Mix ${summary.mixPreferred}/${summary.rounds}, p=${summary.pValue}).`);
  });
  if (window.AetherMix?.barkRefBlind) window.AetherMix.barkRefBlind.getTransportAdapter = getAdapter;
}
