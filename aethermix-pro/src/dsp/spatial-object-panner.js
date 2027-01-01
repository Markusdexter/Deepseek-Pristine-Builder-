/**
 * AetherMix Pro v2.7 (V27-3) — Loudness-Normalized Spatial Object Panner
 * 3D Azimuth/Elevation/Distance trajectory keyframe automation & ITU-R BS.2076 ADM BWF export.
 */

// Pure-JS ITU-R BS.2076 + EBU Tech 3364 ADM BWF trajectory writer

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

function formatAdmTime(sec) {
  const s = Math.max(0, sec);
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${secs.toFixed(5).padStart(8, "0")}`;
}

export class SpatialObjectTrajectory {
  constructor(name = "Object 1") {
    this.name = name;
    this.keyframes = [];
  }

  addKeyframe(timeSec, { azimuthDeg = 0, elevationDeg = 0, distance = 1.0 } = {}) {
    const kf = {
      timeSec: Math.max(0, Number(timeSec) || 0),
      azimuthDeg: clamp(Number(azimuthDeg) || 0, -180, 180),
      elevationDeg: clamp(Number(elevationDeg) || 0, -90, 90),
      distance: clamp(Number(distance) || 1.0, 0.1, 1.0)
    };
    this.keyframes = this.keyframes.filter((k) => Math.abs(k.timeSec - kf.timeSec) > 1e-6);
    this.keyframes.push(kf);
    this.keyframes.sort((a, b) => a.timeSec - b.timeSec);
    return kf;
  }

  evaluateAt(timeSec) {
    if (this.keyframes.length === 0) return { azimuthDeg: 0, elevationDeg: 0, distance: 1.0 };
    if (timeSec <= this.keyframes[0].timeSec) return { ...this.keyframes[0] };
    const last = this.keyframes[this.keyframes.length - 1];
    if (timeSec >= last.timeSec) return { ...last };
    for (let i = 0; i < this.keyframes.length - 1; i++) {
      const a = this.keyframes[i], b = this.keyframes[i + 1];
      if (timeSec >= a.timeSec && timeSec <= b.timeSec) {
        const t = (timeSec - a.timeSec) / Math.max(1e-9, b.timeSec - a.timeSec);
        // Shortest-path angular interpolation for azimuth
        let dAz = b.azimuthDeg - a.azimuthDeg;
        if (dAz > 180) dAz -= 360;
        if (dAz < -180) dAz += 360;
        return {
          azimuthDeg: a.azimuthDeg + dAz * t,
          elevationDeg: a.elevationDeg + (b.elevationDeg - a.elevationDeg) * t,
          distance: a.distance + (b.distance - a.distance) * t
        };
      }
    }
    return { ...last };
  }

  toAdmBlockFormats(totalDurationSec = 1.0) {
    const kfs = this.keyframes.length ? this.keyframes : [{ timeSec: 0, azimuthDeg: 0, elevationDeg: 0, distance: 1.0 }];
    return kfs.map((kf, idx) => {
      const nextT = idx < kfs.length - 1 ? kfs[idx + 1].timeSec : Math.max(totalDurationSec, kf.timeSec + 0.05);
      return {
        id: `AB_00031001_${String(idx + 1).padStart(8, "0")}`,
        rtime: formatAdmTime(kf.timeSec),
        duration: formatAdmTime(Math.max(0.001, nextT - kf.timeSec)),
        azimuthDeg: Number(kf.azimuthDeg.toFixed(2)),
        elevationDeg: Number(kf.elevationDeg.toFixed(2)),
        distance: Number(kf.distance.toFixed(3))
      };
    });
  }
}

/**
 * Render a mono object through a 3D trajectory into stereo with constant-power
 * loudness normalization so total stereo energy matches source energy.
 */
export function renderSpatialObjectStereo(monoSamples, sampleRate = 48000, trajectory = new SpatialObjectTrajectory()) {
  const n = monoSamples ? monoSamples.length : 0;
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  if (n === 0) return { left, right };

  let eIn = 0, eOut = 0;
  const blockSize = 64;
  for (let start = 0; start < n; start += blockSize) {
    const end = Math.min(n, start + blockSize);
    const pos = trajectory.evaluateAt((start + end) * 0.5 / sampleRate);
    // Map azimuth [-90..+90] -> pan angle [0..pi/2]
    const panNorm = clamp(pos.azimuthDeg / 90, -1, 1);
    const theta = (panNorm + 1) * 0.25 * Math.PI;
    // Elevation subtle center-pull + distance weighting
    const elPull = 1 - 0.15 * Math.abs(Math.sin(pos.elevationDeg * Math.PI / 180));
    const gL = Math.cos(theta) * elPull + (1 - elPull) * Math.SQRT1_2;
    const gR = Math.sin(theta) * elPull + (1 - elPull) * Math.SQRT1_2;
    const invNorm = 1 / Math.hypot(gL, gR);
    const distGain = 1 / Math.max(0.4, pos.distance);
    const cL = gL * invNorm * distGain;
    const cR = gR * invNorm * distGain;
    for (let i = start; i < end; i++) {
      const s = monoSamples[i];
      const l = s * cL;
      const r = s * cR;
      left[i] = l;
      right[i] = r;
      eIn += s * s;
      eOut += l * l + r * r;
    }
  }

  // Loudness-normalize output stereo RMS to exact source energy
  if (eIn > 1e-12 && eOut > 1e-12) {
    const gain = Math.sqrt(eIn / eOut);
    for (let i = 0; i < n; i++) { left[i] *= gain; right[i] *= gain; }
  }
  return { left, right };
}

/** Build ITU-R BS.2076 ADM XML with animated audioBlockFormat trajectory for a spatial object. */
export function buildTrajectoryAdmAxml(trajectory, { programmeName = "AetherMix Spatial Master", durationSec = 1.0 } = {}) {
  const blocks = trajectory.toAdmBlockFormats(durationSec);
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const blockXml = blocks.map((b) =>
    `      <audioBlockFormat audioBlockFormatID="${b.id}" rtime="${b.rtime}" duration="${b.duration}">
        <position coordinate="azimuth">${b.azimuthDeg}</position>
        <position coordinate="elevation">${b.elevationDeg}</position>
        <position coordinate="distance">${b.distance}</position>
      </audioBlockFormat>`
  ).join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<ebuCoreMain xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns="urn:ebu:metadata-schema:ebuCore_2014">
  <coreMetadata>
    <format>
      <audioFormatExtended version="ITU-R_BS.2076-2">
        <audioProgramme audioProgrammeID="APR_1001" audioProgrammeName="${esc(programmeName)}">
          <audioContentIDRef>ACO_1001</audioContentIDRef>
        </audioProgramme>
        <audioContent audioContentID="ACO_1001" audioContentName="${esc(trajectory.name)}">
          <audioObjectIDRef>AO_1001</audioObjectIDRef>
        </audioContent>
        <audioObject audioObjectID="AO_1001" audioObjectName="${esc(trajectory.name)}">
          <audioPackFormatIDRef>AP_00031001</audioPackFormatIDRef>
          <audioTrackUIDRef>ATU_00000001</audioTrackUIDRef>
        </audioObject>
        <audioPackFormat audioPackFormatID="AP_00031001" audioPackFormatName="${esc(trajectory.name)}" typeLabel="0003" typeDefinition="Objects">
          <audioChannelFormatIDRef>AC_00031001</audioChannelFormatIDRef>
        </audioPackFormat>
        <audioChannelFormat audioChannelFormatID="AC_00031001" audioChannelFormatName="${esc(trajectory.name)}" typeLabel="0003" typeDefinition="Objects">
${blockXml}
        </audioChannelFormat>
        <audioTrackFormat audioTrackFormatID="AT_00031001_01" audioTrackFormatName="${esc(trajectory.name)}" formatLabel="0001" formatDefinition="PCM">
          <audioStreamFormatIDRef>AS_00031001</audioStreamFormatIDRef>
        </audioTrackFormat>
        <audioStreamFormat audioStreamFormatID="AS_00031001" audioStreamFormatName="${esc(trajectory.name)}" formatLabel="0001" formatDefinition="PCM">
          <audioChannelFormatIDRef>AC_00031001</audioChannelFormatIDRef>
          <audioTrackFormatIDRef>AT_00031001_01</audioTrackFormatIDRef>
        </audioStreamFormat>
        <audioTrackUID UID="ATU_00000001">
          <audioTrackFormatIDRef>AT_00031001_01</audioTrackFormatIDRef>
          <audioPackFormatIDRef>AP_00031001</audioPackFormatIDRef>
        </audioTrackUID>
      </audioFormatExtended>
    </format>
  </coreMetadata>
</ebuCoreMain>`;
}

function padAscii(str, len) {
  const out = new Uint8Array(len);
  for (let i = 0; i < Math.min(len, str.length); i++) out[i] = str.charCodeAt(i) & 0x7f;
  return out;
}

function makeChunk(id, payload) {
  const pad = payload.byteLength & 1;
  const out = new Uint8Array(8 + payload.byteLength + pad);
  for (let i = 0; i < 4; i++) out[i] = id.charCodeAt(i);
  new DataView(out.buffer).setUint32(4, payload.byteLength, true);
  out.set(payload, 8);
  return out;
}

/** Embed the spatial object trajectory axml + matching chna into a WAV ArrayBuffer as valid ADM BWF. */
export function exportSpatialObjectToAdmBwf(wavArrayBuffer, trajectory, opts = {}) {
  const axmlBytes = new TextEncoder().encode(buildTrajectoryAdmAxml(trajectory, opts));
  const chnaPayload = new Uint8Array(4 + 40);
  const cdv = new DataView(chnaPayload.buffer);
  cdv.setUint16(0, 1, true);
  cdv.setUint16(2, 1, true);
  cdv.setUint16(4, 1, true);
  chnaPayload.set(padAscii("ATU_00000001", 12), 6);
  chnaPayload.set(padAscii("AT_00031001_01", 14), 18);
  chnaPayload.set(padAscii("AP_00031001", 11), 32);

  const src = new Uint8Array(wavArrayBuffer);
  const chna = makeChunk("chna", chnaPayload);
  const axml = makeChunk("axml", axmlBytes);
  const out = new Uint8Array(src.byteLength + chna.byteLength + axml.byteLength);
  out.set(src, 0);
  out.set(chna, src.byteLength);
  out.set(axml, src.byteLength + chna.byteLength);
  // Update RIFF chunk size if standard RIFF
  if (out[0] === 0x52 && out[1] === 0x49 && out[2] === 0x46 && out[3] === 0x46) {
    new DataView(out.buffer).setUint32(4, out.byteLength - 8, true);
  }
  return out.buffer;
}
