// AetherMix Pro — Main entry
// Wires UI controls to the AudioEngine, effects, and metering modules.
// Follows signal hierarchy from project blueprints.

import { AudioEngine } from './engine.js';
import { ParametricEQ, DynamicsProcessor, TruePeakLimiter } from './effects.js';
import { MeteringSystem } from './metering.js';

class AetherMixApp {
  constructor() {
    this.engine = null;
    this.eq = null;
    this.dynamics = null;
    this.limiter = null;
    this.metering = null;
    this.tracks = [];
    this.initialized = false;

    this.bindUI();
  }

  bindUI() {
    document.getElementById('addTrack').addEventListener('click', () => this.addTrack());
    document.getElementById('loadFile').addEventListener('click', () => document.getElementById('fileInput').click());
    document.getElementById('fileInput').addEventListener('change', (e) => this.handleFiles(e.target.files));
    document.getElementById('exportBtn').addEventListener('click', () => this.exportWAV());
    document.getElementById('analyzeBtn').addEventListener('click', () => this.analyze());

    // Master gain
    const gainSlider = document.getElementById('masterGain');
    gainSlider.addEventListener('input', (e) => {
      const db = parseFloat(e.target.value);
      document.getElementById('masterGainVal').textContent = db.toFixed(1) + ' dB';
      if (this.engine) this.engine.setMasterGain(db);
    });

    // EQ / Comp listeners (simplified; expand in full implementation)
    document.getElementById('eqLowFreq').addEventListener('input', () => this.updateEQ());
    document.getElementById('eqLowGain').addEventListener('input', () => this.updateEQ());
    document.getElementById('compThresh').addEventListener('input', () => this.updateDynamics());
    document.getElementById('compRatio').addEventListener('input', () => this.updateDynamics());
  }

  async initAudio() {
    if (this.initialized) return;
    this.engine = new AudioEngine();
    await this.engine.init();

    // Master chain following priority hierarchy:
    // Gain staging -> EQ (corrective/tonal) -> Dynamics -> Limiter
    this.eq = new ParametricEQ(this.engine.context);
    this.dynamics = new DynamicsProcessor(this.engine.context);
    this.limiter = new TruePeakLimiter(this.engine.context);

    this.engine.masterGain.connect(this.eq.input);
    this.eq.output.connect(this.dynamics.input);
    this.dynamics.output.connect(this.limiter.input);
    this.limiter.output.connect(this.engine.context.destination);

    this.metering = new MeteringSystem(this.engine.context, this.limiter.output);
    this.metering.start();

    this.initialized = true;
    document.getElementById('status').textContent = 'Audio engine active';
  }

  async addTrack(name = `Track ${this.tracks.length + 1}`) {
    await this.initAudio();
    const track = this.engine.createTrack(name);
    this.tracks.push(track);
    this.renderTracks();
    return track;
  }

  async handleFiles(files) {
    await this.initAudio();
    for (const file of files) {
      const track = await this.addTrack(file.name.replace(/\.[^.]+$/, ''));
      await this.engine.loadFileIntoTrack(track, file);
    }
  }

  renderTracks() {
    const container = document.getElementById('tracks');
    container.innerHTML = '';
    this.tracks.forEach((track, i) => {
      const el = document.createElement('div');
      el.className = 'track';
      el.innerHTML = `
        <div class="track-header">
          <span class="track-name">${track.name}</span>
          <button class="danger" data-idx="${i}">Remove</button>
        </div>
        <label>Volume</label>
        <input type="range" min="-48" max="12" value="0" step="0.1" data-vol="${i}">
        <label>Pan</label>
        <input type="range" min="-1" max="1" value="0" step="0.01" data-pan="${i}">
      `;
      container.appendChild(el);
    });
    // Bind dynamic controls
    container.querySelectorAll('input[data-vol]').forEach(input => {
      input.addEventListener('input', (e) => {
        const idx = parseInt(e.target.dataset.vol);
        this.engine.setTrackGain(this.tracks[idx], parseFloat(e.target.value));
      });
    });
    container.querySelectorAll('input[data-pan]').forEach(input => {
      input.addEventListener('input', (e) => {
        const idx = parseInt(e.target.dataset.pan);
        this.engine.setTrackPan(this.tracks[idx], parseFloat(e.target.value));
      });
    });
    container.querySelectorAll('button.danger').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const idx = parseInt(e.target.dataset.idx);
        this.removeTrack(idx);
      });
    });
  }

  removeTrack(idx) {
    const track = this.tracks[idx];
    this.engine.removeTrack(track);
    this.tracks.splice(idx, 1);
    this.renderTracks();
  }

  updateEQ() {
    if (!this.eq) return;
    const freq = parseFloat(document.getElementById('eqLowFreq').value);
    const gain = parseFloat(document.getElementById('eqLowGain').value);
    this.eq.setLowShelf(freq, gain);
  }

  updateDynamics() {
    if (!this.dynamics) return;
    const thresh = parseFloat(document.getElementById('compThresh').value);
    const ratio = parseFloat(document.getElementById('compRatio').value);
    this.dynamics.setThreshold(thresh);
    this.dynamics.setRatio(ratio);
  }

  async exportWAV() {
    if (!this.engine) return;
    document.getElementById('status').textContent = 'Rendering offline...';
    const blob = await this.engine.exportWAV();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'aethermix-export.wav';
    a.click();
    document.getElementById('status').textContent = 'Export complete';
  }

  analyze() {
    if (this.metering) {
      const analysis = this.metering.getAnalysis();
      console.log('Analysis:', analysis);
      // TODO: AI-assisted suggestions based on spectral/loudness
      document.getElementById('status').textContent = `Analysis: LUFS ~${analysis.lufsApprox.toFixed(1)}`;
    }
  }
}

// Start app
const app = new AetherMixApp();
window.app = app; // for debugging
