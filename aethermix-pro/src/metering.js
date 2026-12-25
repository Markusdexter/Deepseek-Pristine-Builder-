// AetherMix Pro — Metering
// Spectrum analyzer, waveform, LUFS/true-peak approximations.
// Inspired by BS.1770 K-weighting concepts and parallel metering.

export class MeteringSystem {
  constructor(context, sourceNode) {
    this.context = context;
    this.analyser = context.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.8;
    sourceNode.connect(this.analyser);

    this.freqData = new Uint8Array(this.analyser.frequencyBinCount);
    this.timeData = new Uint8Array(this.analyser.fftSize);

    this.spectrumCanvas = document.getElementById('spectrum');
    this.waveformCanvas = document.getElementById('waveform');
    this.lufsEl = document.getElementById('lufs');
    this.truepeakEl = document.getElementById('truepeak');

    this.running = false;
    this.rmsHistory = [];
  }

  start() {
    this.running = true;
    this.draw();
  }

  stop() {
    this.running = false;
  }

  draw() {
    if (!this.running) return;

    this.analyser.getByteFrequencyData(this.freqData);
    this.analyser.getByteTimeDomainData(this.timeData);

    this.drawSpectrum();
    this.drawWaveform();
    this.updateMeters();

    requestAnimationFrame(() => this.draw());
  }

  drawSpectrum() {
    const canvas = this.spectrumCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width = canvas.offsetWidth;
    const h = canvas.height = canvas.offsetHeight;

    ctx.fillStyle = '#0a0c12';
    ctx.fillRect(0, 0, w, h);

    const barWidth = (w / this.freqData.length) * 2.5;
    let x = 0;
    for (let i = 0; i < this.freqData.length; i++) {
      const barHeight = (this.freqData[i] / 255) * h;
      const hue = (i / this.freqData.length) * 240;
      ctx.fillStyle = `hsl(${hue}, 70%, 55%)`;
      ctx.fillRect(x, h - barHeight, barWidth, barHeight);
      x += barWidth + 1;
    }
  }

  drawWaveform() {
    const canvas = this.waveformCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width = canvas.offsetWidth;
    const h = canvas.height = canvas.offsetHeight;

    ctx.fillStyle = '#0a0c12';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#6c5ce7';
    ctx.lineWidth = 1.5;
    ctx.beginPath();

    const sliceWidth = w / this.timeData.length;
    let x = 0;
    for (let i = 0; i < this.timeData.length; i++) {
      const v = this.timeData[i] / 128.0;
      const y = (v * h) / 2;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      x += sliceWidth;
    }
    ctx.stroke();
  }

  updateMeters() {
    // Simple RMS / peak approximation for display
    // Full LUFS requires K-weighting filters + gating (400ms blocks, -70/-10 LKFS)
    let sum = 0;
    let peak = 0;
    for (let i = 0; i < this.timeData.length; i++) {
      const sample = (this.timeData[i] - 128) / 128;
      sum += sample * sample;
      peak = Math.max(peak, Math.abs(sample));
    }
    const rms = Math.sqrt(sum / this.timeData.length);
    const db = 20 * Math.log10(rms + 1e-8);

    this.rmsHistory.push(db);
    if (this.rmsHistory.length > 50) this.rmsHistory.shift();
    const avg = this.rmsHistory.reduce((a, b) => a + b, 0) / this.rmsHistory.length;

    if (this.lufsEl) this.lufsEl.textContent = avg.toFixed(1);
    if (this.truepeakEl) this.truepeakEl.textContent = (20 * Math.log10(peak + 1e-8)).toFixed(1);
  }

  getAnalysis() {
    // Return spectral / loudness features for AI suggestions
    return {
      lufsApprox: parseFloat(this.lufsEl?.textContent || '0'),
      truePeakApprox: parseFloat(this.truepeakEl?.textContent || '0'),
      spectralCentroid: this.estimateCentroid(),
      // More: crest factor, correlation, etc.
    };
  }

  estimateCentroid() {
    let weighted = 0, total = 0;
    for (let i = 0; i < this.freqData.length; i++) {
      const mag = this.freqData[i] / 255;
      weighted += i * mag;
      total += mag;
    }
    return total > 0 ? weighted / total : 0;
  }
}
