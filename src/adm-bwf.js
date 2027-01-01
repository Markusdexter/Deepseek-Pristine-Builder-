/**
 * AetherMix Pro v2.6 (V26-2) — Pure-JS Broadcast ADM BWF (axml / chna) Spatial Metadata Writer & Verifier
 * Compliant with ITU-R BS.2076-2 (ADM XML) & EBU Tech 3364 (chna binary channel assignment chunk).
 */

function xmlEsc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]));
}

function padAscii(str, len) {
  const out = new Uint8Array(len);
  const s = String(str || "");
  for (let i = 0; i < len && i < s.length; i++) out[i] = s.charCodeAt(i) & 0x7f;
  return out;
}

function bedChannelsFor(layout) {
  if (layout === "7.1.4") return ["L","R","C","LFE","Ls","Rs","Lrs","Rrs","Ltf","Rtf","Ltr","Rtr"];
  if (layout === "2.0") return ["L","R"];
  return ["L","R","C","LFE","Ls","Rs"]; // default 5.1
}

function hex8(n) {
  return n.toString(16).toUpperCase().padStart(8, "0");
}

function buildEntries(spec = {}) {
  const bed = bedChannelsFor(spec.bedLayout || "5.1");
  const objects = Array.isArray(spec.objects) ? spec.objects : [];
  const entries = [];
  let idx = 1;
  for (const ch of bed) {
    entries.push({
      trackIndex: idx,
      uid: `ATU_${hex8(idx)}`,
      trackRef: `AT_0001${idx.toString(16).toUpperCase().padStart(4, "0")}_01`,
      packRef: "AP_00010003",
      kind: "DirectSpeakers",
      name: ch
    });
    idx++;
  }
  for (let i = 0; i < objects.length; i++) {
    const o = objects[i];
    entries.push({
      trackIndex: idx,
      uid: `ATU_${hex8(idx)}`,
      trackRef: `AT_0003${(i + 1).toString(16).toUpperCase().padStart(4, "0")}_01`,
      packRef: `AP_0003${(i + 1).toString(16).toUpperCase().padStart(4, "0")}`,
      kind: "Objects",
      name: String(o.name || `Object ${i + 1}`),
      azimuth: Number(o.azimuth) || 0,
      elevation: Number(o.elevation) || 0,
      distance: typeof o.distance === "number" ? o.distance : 1.0
    });
    idx++;
  }
  return entries;
}

/** Generate ITU-R BS.2076-2 ADM XML (axml chunk payload). */
export function buildAdmAxml(spec = {}) {
  const programmeName = xmlEsc(spec.programmeName || "AetherMix Pro ADM Master");
  const entries = buildEntries(spec);
  const uidRefs = entries.map((e) => `          <audioTrackUIDRef>${e.uid}</audioTrackUIDRef>`).join("\n");
  const chanXml = entries.map((e) => {
    if (e.kind === "DirectSpeakers") {
      return `        <audioChannelFormat audioChannelFormatID="AC_0001${e.trackIndex.toString(16).toUpperCase().padStart(4, "0")}" audioChannelFormatName="${xmlEsc(e.name)}" typeLabel="0001" typeDefinition="DirectSpeakers"/>`;
    }
    return `        <audioChannelFormat audioChannelFormatID="AC_0003${e.trackIndex.toString(16).toUpperCase().padStart(4, "0")}" audioChannelFormatName="${xmlEsc(e.name)}" typeLabel="0003" typeDefinition="Objects">
          <audioBlockFormat audioBlockFormatID="AB_0003${e.trackIndex.toString(16).toUpperCase().padStart(4, "0")}_00000001">
            <position coordinate="azimuth">${e.azimuth}</position>
            <position coordinate="elevation">${e.elevation}</position>
            <position coordinate="distance">${e.distance}</position>
          </audioBlockFormat>
        </audioChannelFormat>`;
  }).join("\n");
  const uidDefs = entries.map((e) =>
    `        <audioTrackUID UID="${e.uid}"><audioTrackFormatIDRef>${e.trackRef}</audioTrackFormatIDRef><audioPackFormatIDRef>${e.packRef}</audioPackFormatIDRef></audioTrackUID>`
  ).join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<ebuCoreMain xmlns="urn:ebu:metadata-schema:ebuCore_2016">
  <coreMetadata>
    <format>
      <audioFormatExtended>
        <audioProgramme audioProgrammeID="APR_1001" audioProgrammeName="${programmeName}">
          <audioContentIDRef>ACO_1001</audioContentIDRef>
        </audioProgramme>
        <audioContent audioContentID="ACO_1001" audioContentName="Main Content">
          <audioObjectIDRef>AO_1001</audioObjectIDRef>
        </audioContent>
        <audioObject audioObjectID="AO_1001" audioObjectName="Main Spatial Scene">
${uidRefs}
        </audioObject>
${chanXml}
${uidDefs}
      </audioFormatExtended>
    </format>
  </coreMetadata>
</ebuCoreMain>`;
}

/** Generate binary EBU Tech 3364 chna chunk payload (4-byte header + N * 40-byte audioID entries). */
export function buildChnaChunk(spec = {}) {
  const entries = buildEntries(spec);
  const out = new Uint8Array(4 + entries.length * 40);
  const dv = new DataView(out.buffer);
  dv.setUint16(0, entries.length, true); // numTracks
  dv.setUint16(2, entries.length, true); // numUIDs
  let off = 4;
  for (const e of entries) {
    dv.setUint16(off, e.trackIndex, true);
    out.set(padAscii(e.uid, 12), off + 2);
    out.set(padAscii(e.trackRef, 14), off + 14);
    out.set(padAscii(e.packRef, 11), off + 28);
    out[off + 39] = 0; // padding
    off += 40;
  }
  return out;
}

function makeChunk(id, payloadBytes) {
  const pad = payloadBytes.byteLength & 1;
  const out = new Uint8Array(8 + payloadBytes.byteLength + pad);
  for (let i = 0; i < 4; i++) out[i] = id.charCodeAt(i);
  new DataView(out.buffer).setUint32(4, payloadBytes.byteLength, true);
  out.set(payloadBytes, 8);
  return out;
}

/** Append word-aligned chna + axml chunks to a RIFF or RF64 WAV ArrayBuffer. */
export function embedAdmBwfChunks(wavArrayBuffer, spec = {}) {
  const src = new Uint8Array(wavArrayBuffer);
  const chna = makeChunk("chna", buildChnaChunk(spec));
  const axmlBytes = new TextEncoder().encode(buildAdmAxml(spec));
  const axml = makeChunk("axml", axmlBytes);

  const srcPad = src.byteLength & 1;
  const total = src.byteLength + srcPad + chna.byteLength + axml.byteLength;
  const out = new Uint8Array(total);
  out.set(src, 0);
  let off = src.byteLength + srcPad;
  out.set(chna, off); off += chna.byteLength;
  out.set(axml, off);

  const dv = new DataView(out.buffer);
  const magic = String.fromCharCode(out[0], out[1], out[2], out[3]);
  if (magic === "RIFF") {
    dv.setUint32(4, total - 8, true);
  } else if (magic === "RF64" && String.fromCharCode(out[12], out[13], out[14], out[15]) === "ds64") {
    dv.setBigUint64(20, BigInt(total - 8), true);
  }
  return out.buffer;
}

/** Parse and verify ADM BWF (chna + axml) chunks inside a RIFF/RF64 WAV ArrayBuffer. */
export function verifyAdmBwf(wavArrayBuffer) {
  const u8 = wavArrayBuffer instanceof Uint8Array ? wavArrayBuffer : new Uint8Array(wavArrayBuffer);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const errors = [];
  let hasChna = false, hasAxml = false;
  let numTracks = 0, numUIDs = 0, programmeName = "";
  const chnaUids = [];
  let axmlText = "";

  let off = 12;
  while (off + 8 <= u8.byteLength) {
    const id = String.fromCharCode(u8[off], u8[off + 1], u8[off + 2], u8[off + 3]);
    let size = dv.getUint32(off + 4, true);
    if (id === "data" && size === 0xffffffff && String.fromCharCode(u8[12], u8[13], u8[14], u8[15]) === "ds64") {
      size = Number(dv.getBigUint64(28, true));
    }
    const start = off + 8;
    const end = Math.min(u8.byteLength, start + size);
    if (id === "chna") {
      hasChna = true;
      if (end - start >= 4) {
        numTracks = dv.getUint16(start, true);
        numUIDs = dv.getUint16(start + 2, true);
        for (let p = start + 4; p + 40 <= end; p += 40) {
          const uid = String.fromCharCode(...u8.slice(p + 2, p + 14)).replace(/\0+$/, "");
          if (uid) chnaUids.push(uid);
        }
      }
    } else if (id === "axml") {
      hasAxml = true;
      axmlText = new TextDecoder().decode(u8.slice(start, end));
      const m = axmlText.match(/audioProgrammeName="([^"]+)"/);
      if (m) programmeName = m[1];
    }
    off = start + size + (size & 1);
  }

  if (!hasChna) errors.push("Missing chna chunk.");
  if (!hasAxml) errors.push("Missing axml chunk.");
  if (hasChna && hasAxml) {
    for (const uid of chnaUids) {
      if (!axmlText.includes(uid)) errors.push(`chna UID ${uid} missing from axml.`);
    }
  }
  return {
    valid: errors.length === 0 && hasChna && hasAxml,
    hasChna,
    hasAxml,
    numTracks,
    numUIDs,
    programmeName,
    errors
  };
}
