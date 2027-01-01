/**
 * AetherMix Pro v3.0 (V30-3) — OpenTimelineIO (.otio JSON) & DAWproject v1.0 (project.xml)
 * Session Interchange Exporters.
 */

function escXml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Export session tracks and markers to OpenTimelineIO Timeline.1 JSON. */
export function exportOpenTimelineIO(session = {}) {
  const sr = Number(session.sampleRate || 48000);
  const title = String(session.title || "AetherMix Session");
  const tracks = (session.tracks || []).map((t, idx) => {
    const durSamples = Math.round(Math.max(0, Number(t.durationSec || 0)) * sr);
    return {
      OTIO_SCHEMA: "Track.1",
      name: String(t.name || `Track ${idx + 1}`),
      kind: "Audio",
      metadata: { aethermix: { gainDb: Number(t.gainDb || 0), pan: Number(t.pan || 0) } },
      children: [{
        OTIO_SCHEMA: "Clip.1",
        name: String(t.name || `Clip ${idx + 1}`),
        media_reference: {
          OTIO_SCHEMA: "ExternalReference.1",
          target_url: String(t.file || `stems/track_${idx + 1}.wav`)
        },
        source_range: {
          OTIO_SCHEMA: "TimeRange.1",
          start_time: { OTIO_SCHEMA: "RationalTime.1", value: 0, rate: sr },
          duration: { OTIO_SCHEMA: "RationalTime.1", value: durSamples, rate: sr }
        }
      }]
    };
  });

  const markers = (session.markers || []).map((m) => ({
    OTIO_SCHEMA: "Marker.2",
    name: String(m.name || "Marker"),
    color: "CYAN",
    marked_range: {
      OTIO_SCHEMA: "TimeRange.1",
      start_time: { OTIO_SCHEMA: "RationalTime.1", value: Math.round((Number(m.timeSec) || 0) * sr), rate: sr },
      duration: { OTIO_SCHEMA: "RationalTime.1", value: 0, rate: sr }
    }
  }));

  const timeline = {
    OTIO_SCHEMA: "Timeline.1",
    name: title,
    global_start_time: { OTIO_SCHEMA: "RationalTime.1", value: 0, rate: sr },
    metadata: { generator: "AetherMix Pro v3.0.0", bpm: Number(session.bpm || 120) },
    tracks: {
      OTIO_SCHEMA: "Stack.1",
      name: "Audio Tracks",
      markers,
      children: tracks
    }
  };
  return JSON.stringify(timeline, null, 2);
}

/** Export session to DAWproject v1.0 project.xml interchange format. */
export function exportDawprojectXml(session = {}) {
  const title = escXml(session.title || "AetherMix Session");
  const bpm = Number(session.bpm || 120);
  const tracks = session.tracks || [];

  const structTracks = tracks.map((t, i) => {
    const id = escXml(t.id || `trk_${i + 1}`);
    const name = escXml(t.name || `Track ${i + 1}`);
    const gainLin = Math.pow(10, Number(t.gainDb || 0) / 20).toFixed(4);
    const pan = Number(t.pan || 0).toFixed(3);
    return `    <Track id="${id}" name="${name}" contentType="audio">
      <Channel role="regular" audioChannels="2">
        <Volume value="${gainLin}" unit="linear"/>
        <Pan value="${pan}" unit="normalized"/>
      </Channel>
    </Track>`;
  }).join("\n");

  const lanes = tracks.map((t, i) => {
    const id = escXml(t.id || `trk_${i + 1}`);
    const name = escXml(t.name || `Track ${i + 1}`);
    const dur = Number(t.durationSec || 0).toFixed(4);
    const file = escXml(t.file || `stems/track_${i + 1}.wav`);
    return `      <Lanes track="${id}">
        <Clips>
          <Clip name="${name}" time="0" duration="${dur}">
            <Audio file="${file}" channels="2"/>
          </Clip>
        </Clips>
      </Lanes>`;
  }).join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<Project version="1.0">
  <Application name="AetherMix Pro" version="3.0.0"/>
  <Metadata name="${title}"/>
  <Transport>
    <Tempo value="${bpm}" unit="bpm"/>
    <TimeSignature numerator="4" denominator="4"/>
  </Transport>
  <Structure>
${structTracks}
  </Structure>
  <Arrangement>
    <Lanes timeUnit="seconds">
${lanes}
    </Lanes>
  </Arrangement>
</Project>`;
}
