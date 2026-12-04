// Audio features over time, shared by the live analyser (audio.js) and the offline renderer
// (render/): band energies from linear magnitudes, level normalisation, smoothing and beats.
//
// Why linear: the analyser's byte/dB spectrum squeezes loudness so much that a kick drum moves
// the bass level by a few percent. Linear band energy of the same music spans 5x and more.

/** Band boundaries in Hz. */
export const BANDS = { bass: [20, 160], mid: [160, 2000], high: [2000, 8000] };

/** RMS energy of the bins covering f0..f1 Hz. `mags` are linear magnitudes per bin. */
export function bandEnergy(mags, sampleRate, f0, f1) {
  const nyq = sampleRate / 2, n = mags.length;
  const a = Math.max(0, Math.floor(f0 / nyq * n));
  const b = Math.min(n - 1, Math.ceil(f1 / nyq * n));
  let sum = 0;
  for (let i = a; i <= b; i++) sum += mags[i] * mags[i];
  return Math.sqrt(sum / (b - a + 1));
}

/** Raw energies for all bands plus the time-domain RMS (samples as floats, -1..1). */
export function energies(mags, samples, sampleRate) {
  let sq = 0;
  for (let i = 0; i < samples.length; i++) sq += samples[i] * samples[i];
  return {
    bass: bandEnergy(mags, sampleRate, ...BANDS.bass),
    mid:  bandEnergy(mags, sampleRate, ...BANDS.mid),
    high: bandEnergy(mags, sampleRate, ...BANDS.high),
    rms:  Math.sqrt(sq / samples.length),
  };
}

/** Energies → 0..1 levels against a reference ("loud") value per band, scaled by the sensitivity slider. */
export function normalise(e, ref, gain) {
  const out = {};
  for (const k in e) out[k] = Math.min(1, gain * e[k] / (ref[k] || 1e-9));
  return out;
}

/**
 * Live: tracks a slowly decaying peak per band as the reference, so any input level ends up
 * using the whole 0..1 range (sensitivity still scales on top).
 */
export function createLeveler(decayPerFrame = 0.9995) {
  const ref = { bass: 1e-6, mid: 1e-6, high: 1e-6, rms: 1e-6 };
  return {
    ref,
    update(e) {
      for (const k in ref) ref[k] = Math.max(e[k], ref[k] * decayPerFrame);
      return ref;
    },
  };
}

/** Smoothed 0..1 band levels plus a beat detector. `update` takes normalised levels per frame. */
export function createFeatures() {
  const A = { bass: 0, mid: 0, high: 0, rms: 0 };
  const bassHistory = [];
  let lastBeat = -Infinity;

  /** @param target levels 0..1 for this frame, @param nowMs time in ms. Returns true on a beat. */
  function update(target, nowMs) {
    // Fast attack, slow release — punchy on transients, no flicker in between.
    for (const k in A) {
      const t = target[k];
      A[k] += (t - A[k]) * (t > A[k] ? 0.6 : 0.12);
    }
    // Beat: bass energy well above its own recent average, with a lockout.
    bassHistory.push(target.bass);
    if (bassHistory.length > 43) bassHistory.shift();          // ~0.7 s at 60 fps
    const avg = bassHistory.reduce((s, v) => s + v, 0) / bassHistory.length;
    if (target.bass > avg * 1.3 && target.bass > 0.15 && nowMs - lastBeat > 260) {
      lastBeat = nowMs;
      return true;
    }
    return false;
  }

  return { A, update };
}
