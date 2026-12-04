// The render engine: time-based state (scroll, drift, hue, beat kicks) and one draw call.
// Driven by requestAnimationFrame in main.js, or frame by frame by render.js.
import { P, C, state } from './state.js';
import { hexToRGB } from './presets.js';
import { initGL } from './gl.js';
import { GLYPH_COUNT } from './glyphs.js';
import { size } from './source.js';

const DEG = Math.PI / 180;

export function createEngine(canvas) {
  const { gl, U } = initGL(canvas);
  let scrollPhase = 0, kickPhase = 0, kickTarget = 0;
  let drift = 0, hue = 0, hueTarget = 0, gradSpin = 0;
  let gSeed = 0, gFlash = 0, gTick = 0, pDrift = 0, dTime = 0;   // glitch: slice/bar seed, beat flash, steady re-roll clock

  function resize(w, h) {
    canvas.width = Math.max(2, Math.round(w));
    canvas.height = Math.max(2, Math.round(h));
    gl.viewport(0, 0, canvas.width, canvas.height);
  }

  /** A beat happened: lines jump and the hue turns, both settling back in render(). */
  function beat() {
    kickTarget += P.beatKick;
    hueTarget  += P.beatHue * DEG;
    if (state.mode === 'dubuffet' ? P.dBeatRecol : (state.mode !== 'paint' || P.pBeatRelay)) gSeed += 17.3;   // new slices/bars on every beat (paint: optional)
    gFlash      = 1;
  }

  /**
   * Advances the animation by dt seconds and draws one frame.
   * @param nowSec time for the shader's uTime, @param A smoothed audio features,
   * @param px device pixels per CSS pixel (line spacing is given in CSS pixels).
   */
  function render(nowSec, dt, A, px) {
    // Time-based state. Mid energy speeds up the warp drift a little on top of the slider.
    scrollPhase += P.scroll * dt;
    kickPhase   += (kickTarget - kickPhase) * 0.25;
    drift       += P.drift * dt * (1 + 2 * P.aWarp * A.mid);
    hue         += (hueTarget - hue) * 0.15;
    gradSpin    += P.gradSpin * DEG * dt;
    gFlash      *= Math.exp(-dt / (state.mode === 'paint' ? 0.09 : 0.18));   // paint: short, fast hits
    pDrift      += (P.pDrift ?? 0) * dt;
    dTime       += (P.dSpeed ?? 0.15) * dt * (1 + (P.dBassWarp ?? 0) * A.bass * A.bass * 3);
    gTick       += (state.mode === 'dubuffet' ? (P.dRate ?? 0) : state.mode === 'paint' ? (P.pRate ?? 0) : state.mode === 'ascii' ? (P.aRate ?? 0) : (P.gRate ?? 0)) * dt * (1 + 2 * A.bass);
    if (gTick >= 1) { gSeed += Math.floor(gTick) * 3.7; gTick %= 1; }

    gl.uniform2f(U.uResolution, canvas.width, canvas.height);
    gl.uniform2f(U.uSrcSize, size.w, P.ctrl ? size.h / 2 : size.h);   // control video: two stacked bands
    gl.uniform1f(U.uTime, nowSec);
    gl.uniform1f(U.uMode, state.mode === 'dubuffet' ? 5 : state.mode === 'paint' ? 4 : state.mode === 'ascii' ? 3 : state.mode === 'glitch' ? 2 : state.mode === 'dots' ? 1 : 0);

    gl.uniform1f(U.uGain,     P.gain);
    gl.uniform1f(U.uContrast, P.contrast + P.aContrast * A.rms);
    gl.uniform1f(U.uPivot,    P.pivot);
    gl.uniform1f(U.uSoft,     P.soft);
    gl.uniform1f(U.uInvert,   P.invert);
    gl.uniform1f(U.uFit,      P.fit);

    // Audio-driven parameters scale a base value, never replace it, so pulling an
    // "audio → look" slider to 0 gives back exactly the static look.
    gl.uniform1f(U.uPeriod,     P.period * px);
    gl.uniform1f(U.uAngle,      P.angle * DEG);
    gl.uniform1f(U.uCurve,      P.curve);
    gl.uniform2f(U.uCenter,     P.centerX, P.centerY);
    gl.uniform1f(U.uWarp,       P.warp * (1 + P.aWarp * A.mid));
    gl.uniform1f(U.uWarpScale,  P.warpScale);
    gl.uniform2f(U.uDrift,      drift, drift * 0.37 + 3.1);
    gl.uniform1f(U.uFillMin,    P.fillMin);
    gl.uniform1f(U.uFillMax,    P.fillMax);
    // Lines: bass adds fill with a square curve — thin between beats, (almost) solid on the hit.
    gl.uniform1f(U.uWidthMul,   1 + P.aWidth * A.bass);
    gl.uniform1f(U.uWidthAdd,   P.aWidth * A.bass * A.bass);
    // Where the bass fill lands: two spots in canvas units (0,0 = bottom left, 1,1 = top right).
    // Without a preset the floor is 1 and the fill is even everywhere.
    const spots = P.bassSpots ?? [0, 0, 1, 1];
    gl.uniform4f(U.uBassSpots,  spots[0], spots[1], spots[2], spots[3]);
    gl.uniform1f(U.uBassRadius, P.bassRadius ?? 0.5);
    gl.uniform1f(U.uBassFloor,  P.bassFloor ?? 1);
    gl.uniform1f(U.uScroll,     scrollPhase + kickPhase);
    gl.uniform1f(U.uVib,        P.aVib * A.bass * 0.5);
    gl.uniform1f(U.uCross,      Math.min(1, P.cross + P.aCross * A.high));
    gl.uniform1f(U.uCrossAngle, P.crossAngle * DEG);
    gl.uniform1f(U.uCrossCurve, P.crossCurve ?? P.curve);
    gl.uniform1f(U.uCrossWarp,  P.crossWarp ?? 1);
    gl.uniform1f(U.uCtrl,       P.ctrl ? 1 : 0);
    gl.uniform1f(U.uStrand,     P.strand ?? 1);
    gl.uniform1f(U.uCtrlBlur,   P.ctrlBlur ?? 0);
    gl.uniform1f(U.uCtrlErode,  P.ctrlErode ?? 0);

    gl.uniform3fv(U.uInk,      hexToRGB(C.ink));
    gl.uniform3fv(U.uInkMid,   hexToRGB(C.mid));
    gl.uniform3fv(U.uInkLight, hexToRGB(C.light));
    gl.uniform3fv(U.uTL,  hexToRGB(C.tl));
    gl.uniform3fv(U.uTR,  hexToRGB(C.tr));
    gl.uniform3fv(U.uBL,  hexToRGB(C.bl));
    gl.uniform3fv(U.uBR,  hexToRGB(C.br));
    gl.uniform1f(U.uInkTint,   P.inkTint);
    gl.uniform1f(U.uHue,       hue);
    gl.uniform1f(U.uGradAngle, P.gradAngle * DEG + gradSpin);

    if (state.mode === 'glitch') {
      // Audio scales the base values: bass pushes the split and the slices, beats flash the bars.
      const bass2 = A.bass * A.bass;
      gl.uniform1f(U.uGSplit,    (P.gSplit ?? 6) * px * (1 + (P.aSplit ?? 0) * bass2 * 3 + gFlash * 0.8));
      gl.uniform1f(U.uGSlice,    Math.min(1, (P.gSlice ?? 0) + (P.aSlice ?? 0) * bass2 + gFlash * 0.25));
      gl.uniform1f(U.uGSliceAmt, (P.gSliceAmt ?? 0.05) * (1 + 2 * bass2));
      gl.uniform1f(U.uGSeed,     gSeed);
      gl.uniform1f(U.uGBars,     Math.min(1, (P.gBars ?? 0) + (P.aBars ?? 0) * gFlash));
      gl.uniform1f(U.uGScan,     P.gScan ?? 0.5);
      gl.uniform1f(U.uGGrain,    (P.gGrain ?? 0) * (1 + (P.aGrain ?? 0) * A.high));
      gl.uniform1f(U.uGNeon,     P.gNeon ?? 0.7);
      gl.uniform1f(U.uGEdge,     (P.gEdge ?? 0.6) * (1 + 0.6 * A.mid));
      gl.uniform1f(U.uGLift,     P.gLift ?? 0.35);
    }

    if (state.mode === 'dubuffet') {
      const bass2 = A.bass * A.bass;
      gl.uniform1f(U.uDCell,   (P.dCell ?? 90) * px);
      gl.uniform1f(U.uDFine,   P.dFine ?? 0.45);
      gl.uniform1f(U.uDLine,   (P.dLine ?? 5) * px * (1 + (P.dBassLine ?? 0) * bass2));
      gl.uniform1f(U.uDWarp,   (P.dWarp ?? 1.4) * (1 + (P.dBassWarp ?? 0) * bass2));
      gl.uniform1f(U.uDSeed,   gSeed);
      gl.uniform1f(U.uDFill,   Math.min(1, (P.dFill ?? 0.5) + (P.dBeatFill ?? 0) * gFlash));
      gl.uniform1f(U.uDEdge,   P.dEdge ?? 1.2);
      gl.uniform1f(U.uDStripe, (P.dStripe ?? 7) * px);
      gl.uniform1f(U.uDTime,   dTime);
    }

    if (state.mode === 'paint') {
      const bass2 = A.bass * A.bass;
      gl.uniform1f(U.uPCell,    (P.pCell ?? 12) * px);
      gl.uniform1f(U.uPLen,     (P.pLen ?? 7) * (1 + (P.pBassLen ?? 0) * bass2 + (P.pBeatLen ?? 0) * gFlash));
      gl.uniform1f(U.uPAngle,   ((P.pAngle ?? -4) + (P.pMidAngle ?? 0) * (A.mid - 0.5)) * DEG);
      gl.uniform1f(U.uPSeed,    gSeed);
      gl.uniform1f(U.uPAccent,  Math.min(1, (P.pAccent ?? 0.25) + (P.pBeatAcc ?? 0) * gFlash));
      gl.uniform1f(U.uPBristle, P.pBristle ?? 1);
      gl.uniform1f(U.uPSlide,   (P.pBassSlide ?? 0) * (bass2 + gFlash));
      gl.uniform1f(U.uPWild,    P.pWild ?? 0.6);
      gl.uniform1f(U.uPDrift,   pDrift);
      // Colour layout wanders organically: sums of slow sines with unrelated periods (≈ 40–110 s)
      const zt = nowSec * (P.pZoneSpeed ?? 1);
      const ang = (P.pZoneAngle ?? 45) * DEG + 1.3 * Math.sin(zt / 37) + 0.8 * Math.sin(zt / 23 + 1.7);
      const bias = (P.pZoneRange ?? 0.7) * Math.max(-1, Math.min(1, 0.65 * Math.sin(zt / 29 + 0.4) + 0.45 * Math.sin(zt / 61 + 2.1)));
      gl.uniform2f(U.uPZoneDir, Math.cos(ang), Math.sin(ang));
      gl.uniform1f(U.uPZoneBias, bias + (P.pZoneShare ?? 0));
      gl.uniform1f(U.uPZoneT, zt * 0.012);
      gl.uniform1f(U.uPZoneMix, P.pZoneMix ?? 1);
      gl.uniform1f(U.uPSplat,   (P.pSplat ?? 1) * (1 + (P.pHighSplat ?? 0) * A.high));
      gl.uniform1f(U.uPBand,    P.pBand ?? 0.22);
    }

    if (state.mode === 'ascii') {
      const bass2 = A.bass * A.bass;
      gl.uniform1f(U.uGlyphCount, GLYPH_COUNT);
      gl.uniform1f(U.uCell,       (P.cell ?? 14) * px);
      gl.uniform1f(U.uACut,       P.aCut ?? 0.18);
      gl.uniform1f(U.uABoost,     (P.aBoost ?? 0) * bass2);
      gl.uniform1f(U.uAScramble,  Math.min(1, (P.aScramble ?? 0) * gFlash + (P.aHighScr ?? 0) * A.high));
      gl.uniform1f(U.uASeed,      gSeed);
      gl.uniform1f(U.uAWave,      (P.aWave ?? 0) * bass2);
      const pal = [C.tl, C.ink, C.mid, C.light, C.tr, C.bl, C.br].flatMap(hexToRGB);
      gl.uniform3fv(U['uPal[0]'] ?? U.uPal, pal);
    }

    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Animation state, so a renderer can resume after a browser restart without a visible jump. */
  function getState() { return { scrollPhase, kickPhase, kickTarget, drift, hue, hueTarget, gradSpin, gSeed, gFlash, gTick, pDrift, dTime }; }
  function setState(s) { ({ scrollPhase, kickPhase, kickTarget, drift, hue, hueTarget, gradSpin } = s); gSeed = s.gSeed ?? 0; gFlash = s.gFlash ?? 0; gTick = s.gTick ?? 0; pDrift = s.pDrift ?? 0; dTime = s.dTime ?? 0; }

  return { gl, canvas, resize, beat, render, getState, setState };
}
