# Roadmap

Concrete next steps for future development batches:

1. **Real-Time / Streaming Block Engine**: Refactor stateful filters, compressors, and limiters into persistent streaming DSP node classes supporting low-latency block-by-block processing (e.g. 256/512-sample audio callbacks).
2. **Constant-Q Transform (CQT) & Musical Key / Tempo Detection**: Add logarithmic semitone CQT analysis for harmonic key detection, musical pitch-aligned EQ notches, and automatic BPM detection for tempo-synced delays/panners.
3. **Convolution Reverb & Custom IR Loader**: Add partitioned FFT overlap-save convolution reverb supporting user-supplied WAV impulse responses (halls, plates, guitar cabinets).
4. **Sidechain Ducking & Inter-Track Routing in MixerEngine**: Allow one track (e.g. Kick) to key the compressor or dynamic EQ sidechain on another track (e.g. Bass) inside `MixSession`.
5. **Optional Pedalboard / VST3 & Librosa Bridges**: Add guarded plugin wrapper adapters so users with `pedalboard` or `librosa` installed can insert VST3/AU plugins or stem separation directly into `TrackInsertChain`.
6. **Interactive Web / HTML Report Exporter**: Export self-contained HTML mastering & album reports embedding the generated PNG dashboards, loudness tables, and A/B loudness-matched audio players.
