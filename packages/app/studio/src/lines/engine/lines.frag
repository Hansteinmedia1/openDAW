#version 300 es
// Warped-line halftone ("moiré lines").
//
// A scalar phase field runs across the screen: a mix of parallel stripes and
// concentric rings, bent by low-frequency simplex noise. Lines are drawn where
// the field crosses a multiple of the line spacing, and the line *width* is
// driven by the source luminance — dark areas fill in solid, bright areas thin
// out to hairlines. A second, differently-bent family of lines cross-hatches
// the mid-tones and produces the dashed moiré grid.
//
// Colour is a duotone: one ink over a four-corner paper gradient.
//
// Mode 1 swaps the line field for the Silkscreen halftone from ../Silkscreen: a rotated
// dot grid, source sampled at each dot centre, luminance posterised into four zones
// (dark / mid / light / paper) with a fixed radius and its own ink per zone. Angle, dot
// size, scroll, vibration and the second screen (cross-hatch) all still apply.

precision highp float;
precision highp sampler2D;

uniform sampler2D uSrc;
uniform vec2  uResolution;     // canvas size, px
uniform vec2  uSrcSize;        // source size, px
uniform float uTime;           // seconds
uniform float uMode;           // 0 = lines, 1 = silkscreen dots, 2 = glitch, 3 = ascii, 4 = paint, 5 = dubuffet

// image
uniform float uGain;
uniform float uContrast;
uniform float uPivot;          // grey that contrast pivots around
uniform float uSoft;           // mip level: blurs the luminance before it drives width
uniform float uInvert;         // 0 = dark areas solid, 1 = light areas solid
uniform float uFit;            // 0 = cover (crop), 1 = fit (letterbox, keeps proportions)

// lines
uniform float uPeriod;         // spacing between lines, px
uniform float uAngle;          // stripe direction, radians
uniform float uCurve;          // 0 = straight stripes, 1 = concentric rings
uniform vec2  uCenter;         // ring centre, in units of the canvas size
uniform float uWarp;           // bend amplitude, in line spacings
uniform float uWarpScale;      // noise features per screen height
uniform vec2  uDrift;          // noise offset (animated from JS)
uniform float uFillMin;        // line width (0..1 of spacing) in the brightest areas
uniform float uFillMax;        // line width in the darkest areas
uniform float uWidthMul;       // audio: dot size multiplier (dots mode)
uniform float uWidthAdd;       // audio: extra line fill, added so thin lines can go solid (lines mode)
uniform vec4  uBassSpots;      // two points (canvas units, y up) where the bass fill is strongest
uniform float uBassRadius;     // reach of each spot, in units of the canvas diagonal
uniform float uBassFloor;      // bass fill weight far from the spots (1 = everywhere equally)
uniform float uScroll;         // phase offset, in line spacings
uniform float uVib;            // audio: vibration amplitude, in line spacings
uniform float uCross;          // second line family: width relative to the first, 0 = off
uniform float uCrossAngle;     // second family angle offset, radians
uniform float uCrossCurve;     // curvature of the second family (own value, so strands can run straight)
uniform float uCrossWarp;      // warp factor of the second family (× uWarp)
uniform float uCtrl;           // 1 = source is a control video: top half = extra width of family 1 (figure),
                               //     bottom half = width of family 2 (strands); luminance only, no inversion
uniform float uStrand;         // control: strength of the strand glitches (line breaks and jumps)
uniform float uCtrlBlur;       // extra blur (mip levels) of the control bands: the figure goes diffuse
uniform float uCtrlErode;      // noise erosion of the figure edge: 0 = clean mask, 1 = ragged, cloudy

// glitch (mode 2): RGB split, displaced slices, neon posterise, edges, scanlines, bars, sparks
uniform float uGSplit;         // RGB channel offset, px
uniform float uGSlice;         // share of horizontal slices that jump sideways (0..1)
uniform float uGSliceAmt;      // how far they jump, in units of the canvas width
uniform float uGSeed;          // re-rolls slices and bars (beats and a steady rate)
uniform float uGBars;          // coloured bar flash strength
uniform float uGScan;          // scanline strength
uniform float uGGrain;         // spark density
uniform float uGNeon;          // posterise + saturate
uniform float uGEdge;          // edge emphasis
uniform float uGLift;          // dark areas take the gradient colour

// ascii (mode 3): pixel glyphs per cell, density from luminance, colour from a 7-colour ramp
uniform sampler2D uGlyphs;     // atlas, GLYPH_COUNT glyphs of 8×8 side by side
uniform float uGlyphCount;
uniform float uCell;           // cell size, px
uniform float uACut;           // luminance below which a cell stays background
uniform float uABoost;         // audio: lifts luminance (more and denser glyphs)
uniform float uAScramble;      // share of cells showing a random glyph (beats, highs)
uniform float uASeed;
uniform float uAWave;          // audio: rows slide sideways, in cells
uniform vec3  uPal[7];         // [0] background, [1..6] ramp from dark to light

// paint (mode 4): horizontal palette-knife strokes, colour from a zone palette (pink top, green band, blue bottom)
uniform float uPCell;          // stroke height, px
uniform float uPLen;           // stroke length, in stroke heights
uniform float uPAngle;         // stroke angle, radians
uniform float uPSeed;          // re-lays the strokes (beats, steady rate)
uniform float uPAccent;        // share of green/blue accent strokes
uniform float uPBristle;       // bristle streak strength
uniform float uPSlide;         // audio: rows slide sideways, in stroke lengths
uniform float uPSplat;         // dark splatter density
uniform float uPBand;          // height of the middle band (0..1 of the frame)
uniform float uPWild;          // how strongly the strokes curve and flow (0 = straight rows)
uniform float uPDrift;         // slow drift of the direction field
uniform vec2  uPZoneDir;       // direction from the blue zone towards the pink zone (wanders slowly)
uniform float uPZoneBias;      // −1..1: share of pink (−0.7 ≈ 14 %, 0 ≈ 50 %, 0.7 ≈ 86 %)
uniform float uPZoneT;         // slow time for the organic colour field
uniform float uPZoneMix;       // how much the two colours run into each other (organic noise strength)

// dubuffet (mode 5): Hourloupe-style jigsaw cells – thick black wobbly outlines, white / red / blue / striped fills
uniform float uDCell;          // cell size, px (dark areas)
uniform float uDFine;          // cell size factor in bright/busy areas (0.2..1)
uniform float uDLine;          // outline width, px
uniform float uDWarp;          // how organic (wobbly) the cells are
uniform float uDSeed;          // re-colours the cells
uniform float uDFill;          // share of coloured / striped cells
uniform float uDEdge;          // source edges drawn as black lines
uniform float uDStripe;        // stripe width, px
uniform float uDTime;          // slow movement of the cells

// colour
uniform vec3  uInk;            // dark ink (the only ink in lines mode)
uniform vec3  uInkMid, uInkLight;   // dots mode: mid / light zone inks
uniform vec3  uTL, uTR, uBL, uBR;   // paper gradient corners
uniform float uInkTint;        // 0 = flat ink, 1 = ink multiplied with the paper colour
uniform float uHue;            // hue rotation of the paper gradient, radians
uniform float uGradAngle;      // rotation of the gradient, radians

out vec4 fragColor;

const vec3 LUMA = vec3(0.299, 0.587, 0.114);

// ---------------------------------------------------------------- simplex noise (Ashima)
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec3 permute(vec3 x) { return mod289(((x * 34.0) + 1.0) * x); }

float snoise(vec2 v) {
    const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
    vec2 i  = floor(v + dot(v, C.yy));
    vec2 x0 = v - i + dot(i, C.xx);
    vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
    vec4 x12 = x0.xyxy + C.xxzz;
    x12.xy -= i1;
    i = mod289(i);
    vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
    vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
    m = m * m; m = m * m;
    vec3 x  = 2.0 * fract(p * C.www) - 1.0;
    vec3 h  = abs(x) - 0.5;
    vec3 ox = floor(x + 0.5);
    vec3 a0 = x - ox;
    m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
    vec3 g;
    g.x  = a0.x * x0.x + h.x * x0.y;
    g.yz = a0.yz * x12.xz + h.yz * x12.yw;
    return 130.0 * dot(m, g);
}

float fbm(vec2 q) {
    return snoise(q) + 0.3 * snoise(q * 2.03 + vec2(7.1, 3.3));
}

// ---------------------------------------------------------------- helpers
// Cover: fill the canvas, crop the overflow. Fit: keep the source proportions, letterbox.
vec2 srcUV(vec2 p) {
    vec2  ratio  = uResolution / uSrcSize;
    float scale  = uFit > 0.5 ? min(ratio.x, ratio.y) : max(ratio.x, ratio.y);
    vec2  fitted = uSrcSize * scale;
    vec2  off    = (uResolution - fitted) * 0.5;
    return (p - off) / fitted;
}

float luminance(vec2 pYDown) {
    vec2 uv = srcUV(pYDown);
    // Outside the source (fit mode's bars): treat as solid, whatever the invert setting.
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 0.0;
    vec3 c  = textureLod(uSrc, uv, uSoft).rgb;
    c = clamp(c * uGain, 0.0, 1.0);
    float pivot = min(uPivot * uGain, 1.0);
    float L = clamp(mix(pivot, dot(c, LUMA), uContrast), 0.0, 1.0);
    return mix(L, 1.0 - L, uInvert);
}

// The phase field. `centre` lets the two line families bend around different points.
float field(vec2 p, float ang, vec2 centre, float warpN, float curve, float warp) {
    vec2  d      = vec2(cos(ang), sin(ang));
    float stripe = dot(p - 0.5 * uResolution, d);
    float radial = length(p - centre);
    return mix(stripe, radial, curve) + warpN * warp * uPeriod;
}

// Control video: two grey bands stacked (uSrcSize is the size of one band). x = figure / extra width, y = strands.
vec2 ctrlAt(vec2 pYDown) {
    vec2 uv = srcUV(pYDown);
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec2(0.0);
    return clamp(vec2(textureLod(uSrc, vec2(uv.x, uv.y * 0.5), uSoft + uCtrlBlur).r, textureLod(uSrc, vec2(uv.x, 0.5 + uv.y * 0.5), uSoft + uCtrlBlur * 0.5).r) * uGain, 0.0, 1.0);
}

// Antialiased line coverage for a field value and a fill fraction (0 = none, 1 = solid).
float lineInk(float phi, float fill) {
    float x  = phi / uPeriod;
    float d  = abs(fract(x) - 0.5);                 // 0 on the line centre .. 0.5 between lines
    float aa = max(fwidth(phi) / uPeriod * 0.7, 1e-4);
    float hw = fill * (0.5 + 2.0 * aa) - aa;        // fill 0 → nothing, fill 1 → solid, no seam
    return 1.0 - smoothstep(hw - aa, hw + aa, d);
}

vec2 rot(vec2 p, float a) {
    float c = cos(a), s = sin(a);
    return vec2(p.x * c - p.y * s, p.x * s + p.y * c);
}

// One Silkscreen dot screen: nearest centre on the rotated lattice, zone from the
// luminance at that centre, antialiased disc. Returns coverage; writes the zone's ink.
float dotScreen(vec2 p, float ang, vec2 shift, float radiusMul, out vec3 col) {
    float cell = max(uPeriod, 1.0);
    vec2  pr   = rot(p, -ang) + shift;
    vec2  c    = rot(floor(pr / cell + 0.5) * cell - shift, ang);
    float L    = luminance(vec2(c.x, uResolution.y - c.y)) * 255.0;

    float factor;
    if      (L <= 64.0)  { col = uInk;      factor = 1.0; }
    else if (L <= 170.0) { col = uInkMid;   factor = 0.7; }
    else if (L <= 212.0) { col = uInkLight; factor = 0.5; }
    else                 { col = uInk;      return 0.0; }

    float r = cell * 0.5 * factor * radiusMul;
    return 1.0 - smoothstep(r - 0.75, r + 0.75, length(p - c));
}

vec3 hueRot(vec3 c, float a) {
    const vec3 k = vec3(0.57735);
    float cs = cos(a), sn = sin(a);
    return c * cs + cross(k, c) * sn + k * dot(k, c) * (1.0 - cs);
}

// ---------------------------------------------------------------- glitch
float hash1(float n) { return fract(sin(n * 127.1) * 43758.5453); }
float hash2(vec2 v) { return fract(sin(dot(v, vec2(12.9898, 78.233))) * 43758.5453); }

vec3 srcColour(vec2 pYDown) {
    vec2 uv = srcUV(pYDown);
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec3(0.0);
    vec3 c = clamp(textureLod(uSrc, uv, uSoft).rgb * uGain, 0.0, 1.0);
    return clamp((c - uPivot) * uContrast + uPivot, 0.0, 1.0);
}

vec3 saturateCol(vec3 c, float s) { float l = dot(c, LUMA); return clamp(mix(vec3(l), c, s), 0.0, 1.0); }

vec3 paperAt(vec2 p) {
    vec2  g  = p / uResolution - 0.5;
    float ca = cos(uGradAngle), sa = sin(uGradAngle);
    g = clamp(vec2(g.x * ca - g.y * sa, g.x * sa + g.y * ca) + 0.5, 0.0, 1.0);
    return clamp(hueRot(mix(mix(uBL, uBR, g.x), mix(uTL, uTR, g.x), g.y), uHue), 0.0, 1.0);
}

vec3 glitch(vec2 p, vec2 pd) {
    float W = uResolution.x, H = uResolution.y;
    // Slices: bands of varying height; some jump sideways, a few smear one channel further.
    float bandH = mix(6.0, 70.0, hash1(floor(pd.y / 40.0) + uGSeed * 3.1)) * (H / 900.0);
    float band  = floor(pd.y / max(bandH, 2.0));
    float r     = hash2(vec2(band, uGSeed));
    float jump  = r < uGSlice ? (hash2(vec2(band + 7.0, uGSeed)) - 0.5) * 2.0 * uGSliceAmt * W : 0.0;
    float smear = r < uGSlice * 0.35 ? 1.0 : 0.0;
    vec2  q     = pd + vec2(jump, 0.0);

    // RGB split: red and blue move apart horizontally, green a little vertically.
    float sp = uGSplit * (1.0 + smear * 2.5);
    vec3 c;
    c.r = srcColour(q + vec2( sp, 0.0)).r;
    c.g = srcColour(q + vec2(0.0, sp * 0.25)).g;
    c.b = srcColour(q - vec2( sp, 0.0)).b;

    // Edges (luminance gradient) brightened in a complementary colour, like the reference's outlines.
    float e = 1.5;
    float lx = dot(srcColour(q + vec2(e, 0.0)) - srcColour(q - vec2(e, 0.0)), LUMA);
    float ly = dot(srcColour(q + vec2(0.0, e)) - srcColour(q - vec2(0.0, e)), LUMA);
    float edge = clamp(length(vec2(lx, ly)) * 4.0, 0.0, 1.0);

    // Neon: saturate hard, posterise to a few levels, rotate hue with the beat.
    vec3 neon = saturateCol(c, 2.6);
    neon = floor(neon * 4.0 + 0.5) / 4.0;
    neon = hueRot(neon, uHue);
    c = mix(c, neon, uGNeon);
    c += edge * uGEdge * hueRot(vec3(0.2, 1.0, 0.6), uHue + p.y * 0.002);

    // Dark areas take the gradient colour, so black panels glow instead of staying empty.
    vec3 paper = paperAt(p);
    float dark = 1.0 - smoothstep(0.05, 0.35, dot(c, LUMA));
    c = mix(c, paper * 0.55, dark * uGLift);

    // Coloured bars: a few rows light up in the gradient colours (stronger on beats).
    float barRow = floor(pd.y / (H / 46.0));
    float bh = hash2(vec2(barRow, floor(uGSeed)));
    if (bh > 1.0 - 0.22 * uGBars) {
        vec3 bc = hueRot(bh > 1.0 - 0.08 * uGBars ? vec3(0.1, 1.0, 0.25) : vec3(1.0, 0.35, 0.1), uHue + bh * 6.0);
        c = mix(c, max(c, bc), 0.45 * uGBars);
    }

    // Scanlines (2 px) and sparks.
    c *= 1.0 - uGScan * 0.35 * (0.5 + 0.5 * cos(pd.y * 3.14159));
    float spark = step(1.0 - 0.0035 * uGGrain, hash2(floor(p) + fract(uTime * 7.0) * 113.0));
    c += spark * hueRot(vec3(0.3, 1.0, 0.4), hash2(p) * 6.28);

    return clamp(c, 0.0, 1.0);
}

// ---------------------------------------------------------------- ascii
vec3 ascii(vec2 p, vec2 pd) {
    float cs  = max(uCell, 2.0);
    float row = floor(pd.y / cs);
    float wave = uAWave * sin(row * 0.45 + uTime * 2.3) * cs;
    vec2  cell = floor((pd + vec2(wave, 0.0)) / cs);
    vec2  ctr  = (cell + 0.5) * cs - vec2(wave, 0.0);
    vec2  uv   = srcUV(ctr);
    vec3  bg   = uPal[0];
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return bg;
    // Zellfarbe gemittelt (Mip-Stufe passend zur Zellgröße), Kontrast wie in den anderen Looks
    vec3  c  = clamp(textureLod(uSrc, uv, log2(cs * uSrcSize.y / uResolution.y)).rgb * uGain, 0.0, 1.0);
    float L  = clamp((dot(c, LUMA) - uPivot) * uContrast + uPivot + uABoost, 0.0, 1.0);
    float t  = clamp((L - uACut) / max(1.0 - uACut, 1e-3), 0.0, 1.0);
    if (L < uACut) return bg;
    float gi = floor(t * (uGlyphCount - 1.0) + 0.5);
    float rnd = hash2(cell + uASeed);
    if (rnd < uAScramble) gi = floor(hash2(cell * 1.7 + uASeed + 3.0) * uGlyphCount);
    gi = clamp(gi, 1.0, uGlyphCount - 1.0);
    // Farbe aus der Rampe nach Helligkeit (6 Stufen)
    int ci = 1 + int(clamp(floor(t * 6.0), 0.0, 5.0));
    vec3 ink = uPal[ci];
    vec2 local = fract((pd + vec2(wave, 0.0)) / cs);
    float m = texture(uGlyphs, vec2((gi + local.x) / uGlyphCount, local.y)).r;
    // Zeichen auf etwas dunklerem Grund der eigenen Stufe, damit Flächen wie in der Vorlage zusammenhalten
    vec3 under = ci >= 4 ? mix(bg, ink, 0.0) : bg;
    return mix(under, ink, m);
}

// ---------------------------------------------------------------- paint
float srcVal(vec2 pd) {
    vec2 uv = srcUV(pd);
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 0.0;
    vec3 c = clamp(textureLod(uSrc, uv, uSoft).rgb * uGain, 0.0, 1.0);
    float L = clamp((dot(c, LUMA) - uPivot) * uContrast + uPivot, 0.0, 1.0);
    return mix(L, 1.0 - L, uInvert);       // 1 = ground colour, 0 = dark figure
}

// One stroke layer on a flowing, curved field. Returns colour value v, stroke id, local coords; mask = inside the
// rounded, tapered stroke shape (outside, a layer underneath shows through).
vec4 strokeLayer(vec2 pd, float cell, float lenF, float seed, out float mask) {
    // Domain warp: rows become flowing curves (no seams), slowly drifting
    vec2 q0 = rot(pd, -uPAngle);
    float fs = cell * 16.0;
    vec2 w  = vec2(snoise(q0 / fs + vec2(seed * 0.011, uPDrift)), snoise(q0 / (fs * 1.6) + vec2(5.2, uPDrift * 0.7 + seed * 0.007)));
    vec2 q  = q0 + uPWild * vec2(w.y * cell * 5.0, w.x * cell * 7.0);
    float row = floor(q.y / cell);
    float rh  = hash2(vec2(row, seed));
    float len = cell * lenF * (0.6 + 0.9 * rh);
    float off = hash2(vec2(row, seed + 9.0)) * len + uPSlide * len * sin(row * 0.7 + seed);
    float seg = floor((q.x + off) / len);
    float sid = hash2(vec2(seg * 1.31 + seed, row * 0.77));
    // stroke centre in warped space → back to screen space (warp is locally ~identity)
    vec2 ctrQ = vec2((seg + 0.5) * len - off, (row + 0.5) * cell);
    vec2 ctr  = pd + rot(ctrQ - q, uPAngle);
    float v   = srcVal(ctr);
    vec2 local = vec2((q.x + off) / len - seg, fract(q.y / cell));
    // rounded, tapered shape: full width in the middle, round ends, wobbly edge
    float t   = 2.0 * local.x - 1.0;
    float hw  = 0.5 * sqrt(max(0.0, 1.0 - pow(abs(t), 2.0 + 3.0 * sid))) * (0.85 + 0.25 * snoise(vec2(local.x * 3.0 + sid * 9.0, row)));
    mask = step(abs(local.y - 0.5), hw);
    return vec4(v, sid, local);
}

// Organic colour field: 1 = pink zone, 0 = blue zone. A wandering direction (e.g. bottom left → top right), a
// share that drifts between ~14 % and ~86 %, and slow noise so the two colours run into each other.
float zoneAt(vec2 pd) {
    vec2 g = pd / uResolution - 0.5; g.y = -g.y;   // y up
    float d = dot(g, normalize(uPZoneDir)) * 1.6;
    float n = snoise(pd / uResolution.y * 1.3 + vec2(uPZoneT, -uPZoneT * 0.6)) + 0.5 * snoise(pd / uResolution.y * 3.1 - vec2(uPZoneT * 0.8, 2.0));
    return d + uPZoneMix * 0.55 * n + uPZoneBias;   // > 0 → pink
}

vec3 paletteAt(float v, float zone, float id, float accent) {
    vec3 pinkL = uTR, rose = uTL, grey = uInkLight, blue = uInkMid, navy = uInk, green = uBL, cyan = uBR;
    float top  = smoothstep(-uPBand * 0.5, uPBand * 0.5, zone);   // 1 = pink zone
    vec3 groundLight = mix(mix(grey, cyan, 0.35), mix(pinkL, rose, id * 0.6), top);
    vec3 groundMid   = mix(blue, mix(rose, grey, 0.35), top);
    if (accent > 0.5) groundLight = groundMid = (fract(id * 7.31) > 0.45 ? green : cyan);
    vec3 c = mix(navy, groundMid, smoothstep(0.08, 0.45, v));
    return mix(c, groundLight, smoothstep(0.45, 0.85, v));
}

vec3 paint(vec2 p, vec2 pd) {
    float zone = zoneAt(pd);
    float ma, mb, mc;
    vec4 c0 = strokeLayer(pd + 53.0, uPCell * 4.0, uPLen * 0.7, uPSeed + 11.0, mc);   // under-layer, wide strokes
    c0 = mc > 0.5 ? c0 : strokeLayer(pd + 97.0, uPCell * 5.5, uPLen * 0.6, uPSeed + 23.0, mc);
    vec4 a  = strokeLayer(pd, uPCell * 2.6, uPLen, uPSeed, ma);                   // main strokes
    vec4 b  = strokeLayer(pd + 17.0, uPCell, uPLen * 0.8, uPSeed + 3.0, mb);      // fine strokes where detail matters
    vec4 s  = ma > 0.5 ? a : c0;
    if (mb > 0.5 && abs(b.x - s.x) > 0.18) s = b;
    // accent strokes: mostly in the middle band
    float band = 1.0 - smoothstep(uPBand * 0.5, uPBand * 0.5 + 0.15, abs(zone));   // accents along the colour border
    float accent = step(s.y, uPAccent * (0.25 + band));
    vec3 c = paletteAt(s.x, zone + (s.y - 0.5) * 0.12, s.y, accent);
    // bristles: streaks along the stroke, dry-brush break-up towards the stroke ends
    // straight bristle lines across the stroke height, fading in and out along the stroke
    float bl = floor(s.w * 22.0);
    float br = hash2(vec2(bl, s.y * 50.0));
    float streak = mix(0.5, br, 0.5 + 0.5 * sin(s.z * 6.2831 * (0.5 + br) + s.y * 20.0));
    c *= 1.0 - uPBristle * 0.22 * (streak - 0.5) - uPBristle * 0.08 * br;
    // dark splatters
    float sp = hash2(floor(p / 3.0) + floor(uPSeed));
    if (sp > 1.0 - 0.0012 * uPSplat) c = uInk;
    return clamp(c, 0.0, 1.0);
}

// ---------------------------------------------------------------- dubuffet
vec2 hash22(vec2 v) { return fract(sin(vec2(dot(v, vec2(127.1, 311.7)), dot(v, vec2(269.5, 183.3)))) * 43758.5453); }

// Voronoi on a warped plane: returns (border distance, cell id, cell centre x, y)
vec4 cells(vec2 q, float size) {
    vec2 g = q / size, gi = floor(g), gf = fract(g);
    float d1 = 9.0, d2 = 9.0; vec2 best = vec2(0.0), bestP = vec2(0.0);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        vec2 o = vec2(float(x), float(y));
        vec2 h = hash22(gi + o);
        vec2 pt = o + 0.5 + 0.42 * sin(uDTime * (0.6 + h) + 6.2831 * h) - gf;
        float d = dot(pt, pt);
        if (d < d1) { d2 = d1; d1 = d; best = gi + o; bestP = pt; } else if (d < d2) d2 = d;
    }
    // border distance approximation, in px
    float border = (sqrt(d2) - sqrt(d1)) * 0.5 * size;
    return vec4(border, hash2(best + uDSeed), (g + bestP) * size);
}

float lumAt(vec2 pd, float mip) {
    vec2 uv = srcUV(pd);
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 0.0;
    vec3 c = clamp(textureLod(uSrc, uv, mip).rgb * uGain, 0.0, 1.0);
    return clamp((dot(c, LUMA) - uPivot) * uContrast + uPivot, 0.0, 1.0);
}

vec3 dubuffet(vec2 p, vec2 pd) {
    vec3 white = uTL, black = uInk, red = uInkMid, blue = uInkLight;
    // organic warp: cells become rounded, jigsaw-like
    float ws = uDCell * 3.0;
    vec2 w = vec2(snoise(pd / ws + vec2(uDTime * 0.05, 1.3)), snoise(pd / ws + vec2(4.1, uDTime * 0.04)));
    vec2 q = pd + uDWarp * uDCell * 0.55 * w;

    float L = lumAt(pd, 4.0);
    // bright / busy areas (faces, text) get smaller cells; two scales blended by a hard choice with its own outline
    float fine = smoothstep(0.18, 0.5, L);
    vec4 cA = cells(q, uDCell);
    vec4 cB = cells(q + 31.0, uDCell * uDFine);
    vec4 c = fine > 0.5 ? cB : cA;
    float lw = uDLine * (fine > 0.5 ? 0.75 : 1.0);

    // fill: dark cells mostly white (calm), bright cells red / blue / striped
    vec2 centre = c.zw - uDWarp * uDCell * 0.55 * w;   // approx. back to screen space
    float Lc = lumAt(centre, 3.0);
    float id = c.y, pick = fract(id * 7.13);
    float coloured = step(pick, uDFill * (0.25 + 1.2 * Lc));
    vec3 fill = white;
    if (coloured > 0.5) {
        float kind = fract(id * 3.71);
        vec3 col = kind < 0.5 ? red : blue;
        if (fract(id * 11.3) < 0.55) {
            // diagonal stripes with a per-cell angle
            float a = (fract(id * 5.9) < 0.5 ? 0.785 : -0.785) + (fract(id * 2.3) - 0.5) * 0.6;
            float st = dot(pd, vec2(cos(a), sin(a))) / max(uDStripe, 1.0);
            fill = mod(st, 2.0) < 1.0 ? col : white;
        } else fill = col;
    }
    // second, inner contour line in some cells (typical Hourloupe hatching of the outline)
    float inner = step(fract(id * 13.7), 0.45) * (1.0 - smoothstep(lw * 2.4, lw * 2.4 + 1.2, c.x)) * smoothstep(lw * 1.6, lw * 1.6 + 1.2, c.x);
    vec3 col = mix(fill, black, inner);
    // outline (wobbly width)
    float lwW = lw * (0.8 + 0.4 * snoise(pd / (uDCell * 0.7)));
    col = mix(black, col, smoothstep(lwW, lwW + 1.2, c.x));
    // source edges as black lines (face, letters)
    float e = 1.5;
    float gx = lumAt(pd + vec2(e, 0.0), 1.0) - lumAt(pd - vec2(e, 0.0), 1.0);
    float gy = lumAt(pd + vec2(0.0, e), 1.0) - lumAt(pd - vec2(0.0, e), 1.0);
    float edge = smoothstep(0.08, 0.2, length(vec2(gx, gy)) * uDEdge);
    col = mix(col, black, edge);
    return col;
}

// ---------------------------------------------------------------- main
void main() {
    vec2 p  = gl_FragCoord.xy;
    vec2 pd = vec2(p.x, uResolution.y - p.y);       // y-down, for sampling the source

    if (uMode > 4.5) { fragColor = vec4(dubuffet(p, pd), 1.0); return; }
    if (uMode > 3.5) { fragColor = vec4(paint(p, pd), 1.0); return; }
    if (uMode > 2.5) { fragColor = vec4(ascii(p, pd), 1.0); return; }
    if (uMode > 1.5) { fragColor = vec4(glitch(p, pd), 1.0); return; }

    float vib   = uVib * uPeriod * sin(uTime * 180.0 + p.y * 0.07 + p.x * 0.03);
    float phase = uScroll * uPeriod;

    float ink;
    vec3  inkBase = uInk;

    if (uMode > 0.5) {
        // Silkscreen dots. Fit-mode bars stay solid ink.
        vec2 uv = srcUV(pd);
        if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
            ink = 1.0;
        } else {
            vec2 shift = vec2(phase, 0.0) + vec2(vib, vib * 0.7);
            vec3 colA, colB;
            ink = dotScreen(p, uAngle, shift, uWidthMul, colA);
            inkBase = colA;
            if (uCross > 0.001) {
                float b = dotScreen(p, uAngle + uCrossAngle, -shift * 0.5, uWidthMul * uCross, colB);
                if (b > ink) { ink = b; inkBase = colB; }
            }
        }
    } else {
        float L    = luminance(pd);
        // Bass fill is strongest around two spots (e.g. bottom left and top right) and fades
        // towards uBassFloor elsewhere, so the pumping has a place instead of covering everything.
        vec2  gn   = p / uResolution;
        float diag = length(uResolution) / max(uResolution.y, 1.0);
        float d    = min(distance(gn, uBassSpots.xy), distance(gn, uBassSpots.zw)) / max(uBassRadius * diag, 1e-3);
        float w    = mix(uBassFloor, 1.0, 1.0 - smoothstep(0.0, 1.0, d));
        vec2  q  = p / uResolution.y;                // resolution-independent noise space
        float n1 = fbm(q * uWarpScale + uDrift);

        vec2  cv = uCtrl > 0.5 ? ctrlAt(pd) : vec2(0.0);
        float figure = 0.0, glitch = 0.0;
        if (uCtrl > 0.5) {
            // figure: blurred mask, eroded by noise → a cloudy, ragged thickening of the lines
            float nz = fbm(q * 7.0 + uDrift * 0.4 + 3.0);
            figure = smoothstep(0.25, 0.8, cv.x * (1.0 + 0.4 * uCtrlErode) + uCtrlErode * 0.45 * (nz - 0.35));
            glitch = cv.y * uStrand;
        }
        // control video: the background pumps with the bass, the figure sits at uFillMax above it; the strands
        // thin the lines out (breaks)
        float fill = uCtrl > 0.5 ? mix(clamp(uFillMin + uWidthAdd * w, 0.0, 1.0), uFillMax, figure) * (1.0 - 0.7 * glitch)
                                 : clamp(mix(uFillMax, uFillMin, L) + uWidthAdd * w, 0.0, 1.0);

        vec2  c1   = uCenter * uResolution;
        float phi1 = field(p, uAngle, c1, n1, uCurve, uWarp) + phase + vib;
        // strands as glitches: along a strand the lines jump sideways by a noisy, stepped amount
        if (glitch > 0.001) {
            float stepN = floor(snoise(q * 22.0 + uDrift.yx) * 3.0 + 0.5) / 3.0;   // −1, −⅔ … 1 in steps
            phi1 += glitch * uPeriod * (1.6 * stepN + 0.8);
        }
        ink = lineInk(phi1, fill);

        // second family: cross-hatch everywhere (uCross) plus, with a control video, the strands leaving the figure
        // control video: strands are the only place family 2 appears (unless uCross > 0); the bass pumps them too
        float fill2 = clamp(fill * uCross + (uCtrl > 0.5 ? cv.y * (uStrand + uWidthAdd * w) : 0.0), 0.0, 1.0);
        if (fill2 > 0.001) {
            vec2  c2   = (vec2(1.0) - uCenter) * uResolution;   // bend around the opposite corner
            float n2   = fbm(q * uWarpScale * 1.3 + uDrift.yx + 5.0);
            float phi2 = field(p, uAngle + uCrossAngle, c2, n2, uCrossCurve, uWarp * uCrossWarp) - phase * 0.5 + vib;
            ink = max(ink, lineInk(phi2, fill2));
        }
    }

    // Paper: four-corner gradient, rotatable, hue-shiftable.
    vec2  g  = p / uResolution - 0.5;
    float ca = cos(uGradAngle), sa = sin(uGradAngle);
    g = clamp(vec2(g.x * ca - g.y * sa, g.x * sa + g.y * ca) + 0.5, 0.0, 1.0);
    vec3 paper = mix(mix(uBL, uBR, g.x), mix(uTL, uTR, g.x), g.y);
    paper = clamp(hueRot(paper, uHue), 0.0, 1.0);

    vec3 inkCol = mix(inkBase, min(inkBase * paper * 1.6, vec3(1.0)), uInkTint);

    fragColor = vec4(mix(paper, inkCol, ink), 1.0);
}
