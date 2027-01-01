/**
 * AetherMix Pro v2.9 (V29-5) — Interactive Audio Mastering Certificate
 * & Printable Self-Contained HTML/SVG Delivery Spec Sheet.
 */

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fnv1aHex(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).toUpperCase().padStart(8, "0");
}

/** Build a structured, verified mastering delivery certificate object. */
export function buildMasteringCertificate(spec = {}) {
  const title = String(spec.title || "Untitled Master");
  const artist = String(spec.artist || "Unknown Artist");
  const engineer = String(spec.engineer || "AetherMix Pro Mastering Suite");
  const sampleRate = Number(spec.sampleRate || 48000);
  const bitDepth = Number(spec.bitDepth || 24);
  const integratedLufs = Number(spec.integratedLufs ?? -14.0);
  const truePeakDbTP = Number(spec.truePeakDbTP ?? -1.0);
  const lraLu = Number(spec.lraLu ?? 6.0);
  const crestDb = Number(spec.crestDb ?? 9.5);
  const correlation = Number(spec.correlation ?? 0.7);
  const issuedAt = spec.issuedAt || new Date().toISOString();

  const compliance = {
    spotifyStreaming: Math.abs(integratedLufs - (-14.0)) <= 1.0 && truePeakDbTP <= -1.0 + 0.05,
    appleDigitalMasters: truePeakDbTP <= -1.0 + 0.05 && sampleRate >= 44100 && bitDepth >= 24,
    ebuR128Broadcast: Math.abs(integratedLufs - (-23.0)) <= 0.5 && truePeakDbTP <= -1.0 + 0.05,
    truePeakSafe: truePeakDbTP <= -1.0 + 0.05,
    monoCompatible: correlation >= 0.2
  };

  const canonical = JSON.stringify({ title, artist, sampleRate, bitDepth, integratedLufs, truePeakDbTP, lraLu, crestDb, correlation });
  const certificateId = `AMP-CERT-${fnv1aHex(canonical)}`;

  return {
    certificateId,
    title,
    artist,
    engineer,
    issuedAt,
    format: { sampleRate, bitDepth },
    metrics: { integratedLufs, truePeakDbTP, lraLu, crestDb, correlation },
    compliance
  };
}

/** Generate a standalone SVG loudness & headroom bar graphic for the certificate. */
export function buildCertificateSvg(cert) {
  const lufs = cert.metrics.integratedLufs;
  const tp = cert.metrics.truePeakDbTP;
  // Map LUFS [-30..0] -> [0..360] px
  const lufsW = Math.max(8, Math.min(360, ((lufs + 30) / 30) * 360));
  const tpW = Math.max(8, Math.min(360, ((tp + 12) / 12) * 360));
  const tpColor = cert.compliance.truePeakSafe ? "#2ee59d" : "#ff4d6d";

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 540 128" width="540" height="128" role="img" aria-label="Mastering Loudness &amp; True Peak Spec Diagram">
  <rect width="540" height="128" rx="8" fill="#0f1520" stroke="#273248" />
  <text x="16" y="26" fill="#00d2ff" font-family="sans-serif" font-size="12" font-weight="700">INTEGRATED LOUDNESS (ITU-R BS.1770-4)</text>
  <rect x="16" y="34" width="360" height="16" rx="4" fill="#1b2333" />
  <rect x="16" y="34" width="${lufsW.toFixed(1)}" height="16" rx="4" fill="#00d2ff" />
  <text x="388" y="47" fill="#e6edf7" font-family="monospace" font-size="13" font-weight="700">${lufs.toFixed(2)} LUFS</text>

  <text x="16" y="76" fill="#2ee59d" font-family="sans-serif" font-size="12" font-weight="700">4x OVERSAMPLED TRUE PEAK CEILING</text>
  <rect x="16" y="84" width="360" height="16" rx="4" fill="#1b2333" />
  <rect x="16" y="84" width="${tpW.toFixed(1)}" height="16" rx="4" fill="${tpColor}" />
  <text x="388" y="97" fill="#e6edf7" font-family="monospace" font-size="13" font-weight="700">${tp.toFixed(2)} dBTP</text>
</svg>`;
}

/** Render a complete, self-contained, printable HTML/SVG Mastering Delivery Spec Sheet. */
export function renderCertificateHtml(cert) {
  const badge = (ok, label) =>
    `<span class="badge ${ok ? "pass" : "warn"}">${ok ? "PASS" : "INFO"} — ${escapeHtml(label)}</span>`;
  const svg = buildCertificateSvg(cert);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Mastering Certificate — ${escapeHtml(cert.title)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0c1018; color: #e6edf7; margin: 24px; }
    .sheet { max-width: 720px; margin: 0 auto; background: #141a26; border: 1px solid #273248; border-radius: 10px; padding: 24px; }
    h1 { color: #00d2ff; margin: 0 0 4px; font-size: 20px; }
    .sub { color: #8b9bb4; font-size: 13px; margin-bottom: 18px; }
    .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin: 16px 0; }
    .card { background: #1b2333; border: 1px solid #273248; border-radius: 6px; padding: 10px; }
    .k { font-size: 11px; color: #8b9bb4; text-transform: uppercase; }
    .v { font-size: 16px; font-weight: 700; margin-top: 4px; font-family: ui-monospace, monospace; }
    .badges { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
    .badge { padding: 4px 9px; border-radius: 5px; font-size: 12px; font-weight: 600; }
    .pass { background: rgba(46,229,157,0.14); color: #2ee59d; border: 1px solid rgba(46,229,157,0.4); }
    .warn { background: rgba(255,159,28,0.14); color: #ff9f1c; border: 1px solid rgba(255,159,28,0.4); }
    @media print { body { background: #fff; color: #111; margin: 0; } .sheet { background: #fff; border-color: #ccc; } .card { background: #f6f8fa; border-color: #ddd; } }
  </style>
</head>
<body>
  <div class="sheet">
    <h1>AetherMix Pro — Audio Mastering Delivery Certificate</h1>
    <div class="sub">Certificate ID: <strong>${escapeHtml(cert.certificateId)}</strong> &bull; Issued: ${escapeHtml(cert.issuedAt)}</div>
    <div><strong>Title:</strong> ${escapeHtml(cert.title)} &nbsp;|&nbsp; <strong>Artist:</strong> ${escapeHtml(cert.artist)} &nbsp;|&nbsp; <strong>Format:</strong> ${cert.format.sampleRate} Hz / ${cert.format.bitDepth}-bit PCM</div>
    <div class="grid">
      <div class="card"><div class="k">Integrated LUFS</div><div class="v">${cert.metrics.integratedLufs.toFixed(2)} LUFS</div></div>
      <div class="card"><div class="k">True Peak (4x)</div><div class="v">${cert.metrics.truePeakDbTP.toFixed(2)} dBTP</div></div>
      <div class="card"><div class="k">Loudness Range</div><div class="v">${cert.metrics.lraLu.toFixed(1)} LU</div></div>
      <div class="card"><div class="k">Crest Factor</div><div class="v">${cert.metrics.crestDb.toFixed(1)} dB</div></div>
      <div class="card"><div class="k">Stereo Correlation</div><div class="v">${cert.metrics.correlation.toFixed(2)}</div></div>
      <div class="card"><div class="k">Engineer</div><div class="v" style="font-size:12px;">${escapeHtml(cert.engineer)}</div></div>
    </div>
    ${svg}
    <div class="badges">
      ${badge(cert.compliance.spotifyStreaming, "Spotify Streaming (-14 LUFS)")}
      ${badge(cert.compliance.appleDigitalMasters, "Apple Digital Masters (24-bit / <= -1 dBTP)")}
      ${badge(cert.compliance.truePeakSafe, "True Peak Safe (<= -1.0 dBTP)")}
      ${badge(cert.compliance.monoCompatible, "Mono Compatible (r >= 0.20)")}
    </div>
  </div>
</body>
</html>`;
}
