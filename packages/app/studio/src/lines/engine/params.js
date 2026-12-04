// Slider definitions, one group per panel section.
// [key, label, min, max, step, default, onlyInMode?]

export const MODES = ['lines', 'dots', 'glitch', 'ascii', 'paint', 'dubuffet'];

export const COLOUR_PARAMS = [
  ['gradAngle', 'Gradient angle (°)',        0,   360, 1,    0],
  ['gradSpin',  'Gradient rotation (°/s)',  -30,  30,  0.5,  0],
  ['inkTint',   'Ink follows gradient',      0,   1,   0.01, 0.5],
];

export const LINES = [
  ['period',     'Line spacing (px)',         3,    40,  0.5,  9],
  ['fillMin',    'Width in light areas',      0,    1,   0.01, 0.12, 'lines'],
  ['fillMax',    'Width in dark areas',       0,    1,   0.01, 1,    'lines'],
  ['angle',      'Angle (°)',                 0,    180, 1,    90],
  ['curve',      'Curvature',                 0,    1,   0.01, 0.6,  'lines'],
  ['centerX',    'Curve centre X',           -1,    2,   0.01, -0.3, 'lines'],
  ['centerY',    'Curve centre Y',           -1,    2,   0.01, 0.5,  'lines'],
  ['warp',       'Warp (in line spacings)',   0,    30,  0.1,  6,    'lines'],
  ['warpScale',  'Warp scale',                0.2,  6,   0.05, 0.9,  'lines'],
  ['drift',      'Warp drift speed',          0,    1,   0.01, 0.05, 'lines'],
  ['scroll',     'Line scroll (lines/s)',    -3,    3,   0.05, 0],
  ['cross',      'Cross-hatch',               0,    1,   0.01, 0.5],
  ['crossAngle', 'Cross-hatch angle (°)',     0,    180, 1,    90],
  ['crossCurve', 'Cross-hatch curvature',     0,    1,   0.01, 0.6,  'lines'],
  ['crossWarp',  'Cross-hatch warp (×)',      0,    2,   0.05, 1,    'lines'],
  ['ctrl',       'Control video (top = width, bottom = cross width)', 0, 1, 1, 0, 'lines'],
  ['strand',     'Control → line glitches',   0,    2,   0.01, 1,    'lines'],
  ['ctrlBlur',   'Control blur (diffuse figure)', 0, 4,  0.1,  0,    'lines'],
  ['ctrlErode',  'Control edge erosion',      0,    1,   0.01, 0,    'lines'],
  ['renderScale','Render scale',              0.4,  2,   0.05, 1],
];

// Glitch (RGB split, slices, neon, scanlines) – only in glitch mode.
export const GLITCH = [
  ['gSplit',    'RGB split (px)',              0,    40,  0.5,  6,    'glitch'],
  ['gSlice',    'Slices that jump',            0,    1,   0.01, 0.12, 'glitch'],
  ['gSliceAmt', 'Slice jump (of width)',       0,    0.3, 0.005, 0.05, 'glitch'],
  ['gRate',     'Slice re-roll (per s)',       0,    20,  0.5,  4,    'glitch'],
  ['gBars',     'Colour bars',                 0,    1,   0.01, 0.3,  'glitch'],
  ['gScan',     'Scanlines',                   0,    1,   0.01, 0.5,  'glitch'],
  ['gGrain',    'Sparks',                      0,    3,   0.05, 0.6,  'glitch'],
  ['gNeon',     'Neon (posterise)',            0,    1,   0.01, 0.7,  'glitch'],
  ['gEdge',     'Edges',                       0,    2,   0.01, 0.6,  'glitch'],
  ['gLift',     'Dark areas take gradient',    0,    1,   0.01, 0.35, 'glitch'],
];

// ASCII (Pixelzeichen) – nur im ASCII-Look. Farben: „Top left“ = Grund, dann Rampe dunkel → hell:
// Ink, Mid ink, Light ink, Top right, Bottom left, Bottom right (Preset „ASCII — Pixelgrün“).
export const ASCII = [
  ['cell',      'Cell size (px)',              4,    60,  1,    14,   'ascii'],
  ['aCut',      'Background below (luma)',     0,    0.8, 0.01, 0.18, 'ascii'],
  ['aRate',     'Flicker (re-rolls per s)',    0,    20,  0.5,  2,    'ascii'],
];

// Paint (Spachtel-/Pinselstriche) – nur im Paint-Look. Farben: Ink = Nachtblau, Mid = Blau, Light = Graublau,
// Top left = Altrosa, Top right = Rosa, Bottom left = Grün, Bottom right = Türkisblau (Preset „Malerei — Rosa/Blau“).
export const PAINT = [
  ['pCell',     'Stroke height (px)',          4,    60,  1,    12,   'paint'],
  ['pLen',      'Stroke length',               1,    20,  0.5,  7,    'paint'],
  ['pAngle',    'Stroke angle (°)',          -45,    45,  1,    -4,   'paint'],
  ['pAccent',   'Green/blue accents',          0,    1,   0.01, 0.25, 'paint'],
  ['pBristle',  'Bristles',                    0,    2,   0.05, 1,    'paint'],
  ['pSplat',    'Splatters',                   0,    5,   0.1,  1,    'paint'],
  ['pBand',     'Colour border width',         0.05, 0.8, 0.01, 0.3,  'paint'],
  ['pZoneAngle','Colour direction (°, blue → pink)', 0, 360, 1,  45,   'paint'],
  ['pZoneShare','Pink share (offset)',          -1,   1,   0.01, 0,    'paint'],
  ['pZoneRange','Share wanders (± of 100 %)',   0,    1,   0.01, 0.7,  'paint'],
  ['pZoneMix',  'Colours run into each other',  0,    2,   0.05, 1,    'paint'],
  ['pZoneSpeed','Colour layout speed',          0,    3,   0.05, 1,    'paint'],
  ['pRate',     'Re-lay strokes (per s)',      0,    10,  0.05, 0.1,  'paint'],
  ['pWild',     'Curved, flowing strokes',             0,    1,   0.01, 0.6,  'paint'],
  ['pDrift',    'Direction drift (per s)',     0,    0.5, 0.01, 0.03, 'paint'],
];

// Dubuffet (Hourloupe-Zellen) – nur im Dubuffet-Look. Farben: Ink = Schwarz, Mid = Rot, Light = Blau, Top left = Weiß.
export const DUBUFFET = [
  ['dCell',     'Cell size (px)',              20,   300, 1,    90,   'dubuffet'],
  ['dFine',     'Smaller cells in bright areas', 0.2, 1,  0.01, 0.45, 'dubuffet'],
  ['dLine',     'Outline (px)',                1,    20,  0.5,  5,    'dubuffet'],
  ['dWarp',     'Organic shapes',              0,    3,   0.05, 1.4,  'dubuffet'],
  ['dFill',     'Coloured cells',              0,    1,   0.01, 0.5,  'dubuffet'],
  ['dEdge',     'Image edges as lines',        0,    4,   0.05, 1.2,  'dubuffet'],
  ['dStripe',   'Stripe width (px)',           2,    30,  0.5,  7,    'dubuffet'],
  ['dSpeed',    'Cell movement',               0,    2,   0.01, 0.15, 'dubuffet'],
  ['dRate',     'Re-colour (per s)',           0,    5,   0.05, 0.1,  'dubuffet'],
];

export const IMAGE = [
  ['gain',       'Gain / lift',               0.2,  4,   0.01, 1],
  ['contrast',   'Contrast',                  0.5,  3,   0.01, 1.4],
  ['pivot',      'Contrast pivot',            0,    1,   0.01, 0.5],
  ['soft',       'Softness (blur)',           0,    6,   0.1,  1.5],
  ['invert',     'Invert (light = solid)',    0,    1,   1,    0],
  ['fit',        'Fit (keep proportions)',    0,    1,   1,    0],
];

// Audio → look. Each scales a base value; 0 disables it and gives back the static look.
export const REACT = [
  ['audioGain',  'Audio sensitivity',         0.2,  4,   0.05, 1],
  ['aWidth',     'Bass → line width',         0,    1,   0.01, 0.6],
  ['aVib',       'Bass → vibrate',            0,    1,   0.01, 0.3],
  ['aWarp',      'Mid → warp',                0,    2,   0.01, 0.4,  'lines'],
  ['aCross',     'Highs → cross-hatch',       0,    1,   0.01, 0.4],
  ['aContrast',  'RMS → contrast',            0,    2,   0.01, 0.3],
  ['beatKick',   'Beat → line jump',          0,    1,   0.01, 0.25],
  ['beatHue',    'Beat → hue shift (°)',      0,    90,  1,    0],
  ['aSplit',     'Bass → RGB split',          0,    4,   0.05, 1.5,  'glitch'],
  ['aSlice',     'Bass → slices',             0,    1,   0.01, 0.5,  'glitch'],
  ['aBars',      'Beat → colour bars',        0,    1,   0.01, 0.7,  'glitch'],
  ['aGrain',     'Highs → sparks',            0,    4,   0.05, 2,    'glitch'],
  ['aBoost',     'Bass → brighter glyphs',    0,    0.6, 0.01, 0.18, 'ascii'],
  ['aScramble',  'Beat → scrambled glyphs',   0,    1,   0.01, 0.35, 'ascii'],
  ['aHighScr',   'Highs → flicker',           0,    0.5, 0.01, 0.08, 'ascii'],
  ['aWave',      'Bass → rows slide (cells)', 0,    3,   0.05, 0.6,  'ascii'],
  ['pBassLen',   'Bass → longer strokes',     0,    3,   0.05, 1.2,  'paint'],
  ['pBassSlide', 'Bass → strokes slide',      0,    1,   0.01, 0.25, 'paint'],
  ['pBeatAcc',   'Beat → accent strokes',     0,    1,   0.01, 0.4,  'paint'],
  ['pBeatLen',   'Beat → stroke jolt',        0,    3,   0.05, 1.2,  'paint'],
  ['pBeatRelay', 'Beat → re-lay strokes',     0,    1,   1,    0,    'paint'],
  ['pHighSplat', 'Highs → splatters',         0,    6,   0.1,  2,    'paint'],
  ['pMidAngle',  'Mid → stroke angle (°)',    0,    20,  0.5,  4,    'paint'],
  ['dBassLine',  'Bass → thicker outlines',   0,    3,   0.05, 0.8,  'dubuffet'],
  ['dBassWarp',  'Bass → shapes wobble',      0,    2,   0.05, 0.5,  'dubuffet'],
  ['dBeatFill',  'Beat → colour flash',       0,    1,   0.01, 0.25, 'dubuffet'],
  ['dBeatRecol', 'Beat → re-colour cells',    0,    1,   1,    1,    'dubuffet'],
];
