// AetherMix Pro — Effects
// Modular processors following the restorative/mastering pipeline.
// Parametric EQ using BiquadFilterNode (RBJ coefficients under the hood).
// Dynamics with threshold/ratio; TruePeakLimiter with lookahead concept.

export class ParametricEQ {
  constructor(context) {
    this.context = context;
    this.input = context.createGain();
    this.output = context.createGain();

    // Low shelf
    this.lowShelf = context.createBiquadFilter();
    this.lowShelf.type = 'lowshelf';
    this.lowShelf.frequency.value = 100;
    this.lowShelf.gain.value = 0;

    // Mid peak
    this.mid = context.createBiquadFilter();
    this.mid.type = 'peaking';
    this.mid.frequency.value = 1000;
    this.mid.Q.value = 1.0;
    this.mid.gain.value = 0;

    // High shelf
    this.highShelf = context.createBiquadFilter();
    this.highShelf.type = 'highshelf';
    this.highShelf.frequency.value = 8000;
    this.highShelf.gain.value = 0;

    this.input.connect(this.lowShelf);
    this.lowShelf.connect(this.mid);
    this.mid.connect(this.highShelf);
    this.highShelf.connect(this.output);
  }

  setLowShelf(freq, gainDb) {
    this.lowShelf.frequency.setTargetAtTime(freq, this.context.currentTime, 0.01);
    this.lowShelf.gain.setTargetAtTime(gainDb, this.context.currentTime, 0.01);
  }

  setMid(freq, q, gainDb) {
    this.mid.frequency.setTargetAtTime(freq, this.context.currentTime, 0.01);
    this.mid.Q.setTargetAtTime(q, this.context.currentTime, 0.01);
    this.mid.gain.setTargetAtTime(gainDb, this.context.currentTime, 0.01);
  }

  setHighShelf(freq, gainDb) {
    this.highShelf.frequency.setTargetAtTime(freq, this.context.currentTime, 0.01);
    this.highShelf.gain.setTargetAtTime(gainDb, this.context.currentTime, 0.01);
  }

  // Additional bands can be inserted for full parametric (up to 8+ in advanced version)
}

export class DynamicsProcessor {
  constructor(context) {
    this.context = context;
    this.input = context.createGain();
    this.output = context.createGain();

    // Use DynamicsCompressorNode for core; extend with custom for multiband later
    this.comp = context.createDynamicsCompressor();
    this.comp.threshold.value = -18;
    this.comp.ratio.value = 4;
    this.comp.knee.value = 6;
    this.comp.attack.value = 0.003;
    this.comp.release.value = 0.25;

    this.input.connect(this.comp);
    this.comp.connect(this.output);
  }

  setThreshold(db) {
    this.comp.threshold.setTargetAtTime(db, this.context.currentTime, 0.01);
  }

  setRatio(ratio) {
    this.comp.ratio.setTargetAtTime(ratio, this.context.currentTime, 0.01);
  }

  setAttack(seconds) {
    this.comp.attack.setTargetAtTime(seconds, this.context.currentTime, 0.01);
  }

  setRelease(seconds) {
    this.comp.release.setTargetAtTime(seconds, this.context.currentTime, 0.01);
  }

  // Multiband expansion planned: LR4 crossovers + per-band compressors
  // See algorithms doc for LR4: H_LR4,LP(s) = 1/(s^2 + s/Q + 1)^2, Q=1/sqrt(2)
}

export class TruePeakLimiter {
  constructor(context) {
    this.context = context;
    this.input = context.createGain();
    this.output = context.createGain();

    // Simple limiter via compressor with high ratio + makeup, or Waveshaper for soft clip
    // Full true-peak requires 4x oversampling + polyphase FIR (48 taps, Kaiser)
    this.limiter = context.createDynamicsCompressor();
    this.limiter.threshold.value = -1.0;
    this.limiter.ratio.value = 20;
    this.limiter.knee.value = 0;
    this.limiter.attack.value = 0.001;
    this.limiter.release.value = 0.05;

    this.input.connect(this.limiter);
    this.limiter.connect(this.output);

    // TODO: Implement oversampled true-peak detection and gain reduction
    // Reference: true-peak on 4x oversampled signal, 20*log10(max|x_4x|)
  }

  setCeiling(dbtp) {
    this.limiter.threshold.setTargetAtTime(dbtp, this.context.currentTime, 0.01);
  }
}

// Stereo Imager placeholder (M/S processing)
export class StereoImager {
  constructor(context) {
    this.context = context;
    this.input = context.createChannelSplitter(2);
    this.output = context.createChannelMerger(2);
    // Mid/Side encoding/decoding nodes would go here
    // M = (L+R)/2, S = (L-R)/2; width control on S
  }
}
