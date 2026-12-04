// Colour presets. ink = dark ink (the only one in lines mode); mid / light are the other
// two Silkscreen zone inks. The four "Bubble" entries are the first colour of each list
// in Kunst/Bubbles/silkscreen.
const W = '#ffffff';

export const DEFAULT_PRESET = 'Reference — sunset';

export const PRESETS = {
  'Reference — sunset':  { ink: '#2a2452', mid: '#7b3f8c', light: '#d98cc0', tl: '#8cf0c8', tr: '#e23bb5', bl: '#f3ee45', br: '#f5a08a' },
  // ASCII: tl = Grund, Rampe ink → mid → light → tr → bl → br (Farben aus filter-examples/…21.42.49.png)
  'ASCII — Pixelgrün':   { ink: '#141d33', mid: '#ae2a51', light: '#9e897b', tl: '#3b8556', tr: '#c2c3c7', bl: '#b5e554', br: '#f2ef8d' },
  // Paint: ink Nachtblau, mid Blau, light Graublau, tl Altrosa, tr Rosa, bl Grün, br Türkisblau (filter-examples/teardrop-malerei-vorlage.png)
  'Malerei — Rosa/Blau': { ink: '#0b1824', mid: '#0f6a98', light: '#6a87a0', tl: '#cf7d86', tr: '#eea2ae', bl: '#3a9f78', br: '#1786bd' },
  // Dubuffet (Hourloupe): ink Schwarz, mid Rot, light Blau, tl Weiß (filter-examples/dubuffet/)
  'Dubuffet — Hourloupe':  { ink: '#141414', mid: '#d4262c', light: '#1f4c9e', tl: '#f3f1ea', tr: '#f3f1ea', bl: '#f3f1ea', br: '#f3f1ea' },
  'Glitch — Neon':       { ink: '#0b0b14', mid: '#3a2a6a', light: '#7a5aa8', tl: '#ff2f6d', tr: '#2fe6ff', bl: '#7cff3a', br: '#ffdd2f' },
  'Neon':                { ink: '#0b0b14', mid: '#3a2a6a', light: '#7a5aa8', tl: '#00e5ff', tr: '#ff2fb3', bl: '#7cff00', br: '#ffb300' },
  'Risograph':           { ink: '#1d3fbf', mid: '#4f7be6', light: '#9bb7f2', tl: '#fff4d6', tr: '#ffd7a8', bl: '#fff0b8', br: '#ffc9b3' },
  'Ice':                 { ink: '#0f2b46', mid: '#3f6a8c', light: '#8fb3cf', tl: '#dff6ff', tr: '#a4d8ff', bl: '#f0fbff', br: '#c8e8ff' },
  'Mono':                { ink: '#111111', mid: '#555555', light: '#999999', tl: '#f2f2f2', tr: '#f2f2f2', bl: '#f2f2f2', br: '#f2f2f2' },
  'Inverted mono':       { ink: '#f2f2f2', mid: '#aaaaaa', light: '#666666', tl: '#111111', tr: '#111111', bl: '#111111', br: '#111111' },
  'Bubble 1 — Neo-ökologisch':             { ink: '#8d9da1', mid: '#1ffc99', light: '#f4f008', tl: W, tr: W, bl: W, br: W },
  'Bubble 2 — Adaptiv-Pragmatische Mitte': { ink: '#f65d5d', mid: '#c4c0c0', light: '#f9bf7c', tl: W, tr: W, bl: W, br: W },
  'Bubble 3 — Traditionelles Milieu':      { ink: '#572537', mid: '#6d94e4', light: '#9be3f7', tl: W, tr: W, bl: W, br: W },
  'Bubble 4 — Prekäres Milieu':            { ink: '#a2600a', mid: '#e3be6d', light: '#7cd5f9', tl: W, tr: W, bl: W, br: W },
};

// [key, label, onlyInMode?]
export const COLS = [['ink', 'Ink (dark)'], ['mid', 'Mid ink', 'dots'], ['light', 'Light ink', 'dots'],
                     ['tl', 'Top left'], ['tr', 'Top right'], ['bl', 'Bottom left'], ['br', 'Bottom right']];

export const hexToRGB = h => {
  h = h.replace('#', '');
  return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
};
