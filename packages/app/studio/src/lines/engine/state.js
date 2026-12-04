// Everything the user can set, restored from localStorage on load. Any slider can also be
// set from the URL, e.g. ?gain=2.2&warp=4&mode=dots — that overrides saved settings.
import { PRESETS, DEFAULT_PRESET } from './presets.js';
import { MODES } from './params.js';

const STORE = 'lines-fx-v1';

export let saved = {};
try { saved = JSON.parse(localStorage.getItem(STORE) || '{}'); } catch {}

export const QUERY = new URLSearchParams(location.search);

export const P = {};                                      // numeric params, filled by controls.js
export const C = { ...PRESETS[DEFAULT_PRESET], ...(saved.C || {}) };   // colours

export const state = {
  mode: QUERY.get('mode') || saved.mode || 'lines',
  preset: saved.preset || DEFAULT_PRESET,
  fmt: saved.fmt || 'mp4',
};
if (!MODES.includes(state.mode)) state.mode = 'lines';

export const save = () => {
  try { localStorage.setItem(STORE, JSON.stringify({ P, C, mode: state.mode, preset: state.preset, fmt: state.fmt })); } catch {}
};

export const reset = () => { localStorage.removeItem(STORE); location.reload(); };
