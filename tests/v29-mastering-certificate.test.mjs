import test from "node:test";
import assert from "node:assert/strict";
import {
  buildMasteringCertificate,
  buildCertificateSvg,
  renderCertificateHtml
} from "../src/mastering-certificate.js";

test("V29-5: buildMasteringCertificate computes deterministic certificateId and platform compliance badges", () => {
  const spec = {
    title: "Midnight Skyline <Master>",
    artist: "Markus Dexter",
    sampleRate: 48000,
    bitDepth: 24,
    integratedLufs: -14.05,
    truePeakDbTP: -1.12,
    lraLu: 6.4,
    crestDb: 9.8,
    correlation: 0.72
  };
  const c1 = buildMasteringCertificate(spec);
  const c2 = buildMasteringCertificate(spec);
  assert.equal(c1.certificateId, c2.certificateId);
  assert.ok(c1.certificateId.startsWith("AMP-CERT-"));
  assert.equal(c1.compliance.spotifyStreaming, true);
  assert.equal(c1.compliance.truePeakSafe, true);
  assert.equal(c1.compliance.monoCompatible, true);

  const svg = buildCertificateSvg(c1);
  assert.ok(svg.startsWith("<svg") && svg.includes("</svg>"));
  assert.ok(svg.includes("-14.05 LUFS"));

  const html = renderCertificateHtml(c1);
  assert.ok(html.includes("<!DOCTYPE html>"));
  assert.ok(html.includes("@media print"));
  // Must XSS-escape <Master>
  assert.ok(!html.includes("<Master>"));
  assert.ok(html.includes("&lt;Master&gt;"));
});
