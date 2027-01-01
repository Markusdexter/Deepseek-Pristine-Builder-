import test from "node:test";
import assert from "node:assert/strict";
import {
  SpatialObjectTrajectory,
  renderSpatialObjectStereo,
  buildTrajectoryAdmAxml,
  exportSpatialObjectToAdmBwf
} from "../src/dsp/spatial-object-panner.js";
import { verifyAdmBwf } from "../src/adm-bwf.js";
import { encodeWavArrayBuffer } from "../src/exporter.js";

test("V27-3: SpatialObjectTrajectory interpolates 3D azimuth/elevation/distance smoothly", () => {
  const traj = new SpatialObjectTrajectory("Synth Lead");
  traj.addKeyframe(0.0, { azimuthDeg: -90, elevationDeg: 0, distance: 1.0 });
  traj.addKeyframe(2.0, { azimuthDeg: 90, elevationDeg: 45, distance: 0.5 });

  const mid = traj.evaluateAt(1.0);
  assert.ok(Math.abs(mid.azimuthDeg - 0) < 1e-6);
  assert.ok(Math.abs(mid.elevationDeg - 22.5) < 1e-6);
  assert.ok(Math.abs(mid.distance - 0.75) < 1e-6);

  const blocks = traj.toAdmBlockFormats(2.0);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].rtime, "00:00:00.00000");
});

test("V27-3: renderSpatialObjectStereo pans hard left/right while keeping loudness normalized", () => {
  const sr = 48000;
  const n = sr; // 1s
  const mono = new Float32Array(n);
  for (let i = 0; i < n; i++) mono[i] = 0.5 * Math.sin(2 * Math.PI * 440 * i / sr);

  const traj = new SpatialObjectTrajectory("Lead");
  traj.addKeyframe(0.0, { azimuthDeg: -90, elevationDeg: 0, distance: 1.0 }); // left
  traj.addKeyframe(1.0, { azimuthDeg: 90, elevationDeg: 0, distance: 1.0 });  // right

  const { left, right } = renderSpatialObjectStereo(mono, sr, traj);
  // First 100ms should be heavily Left; last 100ms heavily Right
  let lStart = 0, rStart = 0, lEnd = 0, rEnd = 0;
  for (let i = 0; i < 4800; i++) { lStart += left[i] ** 2; rStart += right[i] ** 2; }
  for (let i = n - 4800; i < n; i++) { lEnd += left[i] ** 2; rEnd += right[i] ** 2; }
  assert.ok(lStart > rStart * 5, "Expected left dominance at t=0");
  assert.ok(rEnd > lEnd * 5, "Expected right dominance at t=1");

  // Loudness-normalized total stereo energy should match mono energy within 0.5 dB
  let eMono = 0, eStereo = 0;
  for (let i = 0; i < n; i++) {
    eMono += mono[i] ** 2;
    eStereo += left[i] ** 2 + right[i] ** 2;
  }
  const diffDb = Math.abs(10 * Math.log10(eStereo / eMono));
  assert.ok(diffDb < 0.5, `Expected loudness normalization within 0.5 dB, got ${diffDb.toFixed(2)} dB`);
});

test("V27-3: exportSpatialObjectToAdmBwf embeds animated ITU-R BS.2076 trajectory into verifiable ADM BWF", () => {
  const sr = 48000;
  const ch = [new Float32Array(2400), new Float32Array(2400)];
  const wav = encodeWavArrayBuffer({ numberOfChannels: 2, sampleRate: sr, length: 2400, getChannelData: (c) => ch[c] }, 24);
  const traj = new SpatialObjectTrajectory("Flying Pad");
  traj.addKeyframe(0.0, { azimuthDeg: -45, elevationDeg: 15, distance: 1.0 });
  traj.addKeyframe(0.05, { azimuthDeg: 45, elevationDeg: 35, distance: 0.8 });

  const axml = buildTrajectoryAdmAxml(traj, { programmeName: "Spatial Master", durationSec: 0.05 });
  assert.ok(axml.includes('coordinate="azimuth"'));
  assert.ok(axml.includes('coordinate="elevation"'));
  assert.ok(axml.includes("Flying Pad"));

  const admBuf = exportSpatialObjectToAdmBwf(wav, traj, { programmeName: "Spatial Master", durationSec: 0.05 });
  const check = verifyAdmBwf(admBuf);
  assert.equal(check.valid, true, `ADM BWF verification failed: ${check.errors?.join(", ")}`);
  assert.equal(check.numTracks, 1); assert.equal(check.hasAxml, true); assert.equal(check.hasChna, true);
});
