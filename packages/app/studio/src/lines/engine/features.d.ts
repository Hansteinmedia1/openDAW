import {AudioLevels} from "./engine"

export function energies(magnitudes: Float32Array, samples: Float32Array, sampleRate: number): AudioLevels
export function normalise(energies: AudioLevels, reference: AudioLevels, gain: number): AudioLevels
export function createLeveler(decayPerFrame?: number): { ref: AudioLevels, update(energies: AudioLevels): AudioLevels }
export function createFeatures(): { A: AudioLevels, update(target: AudioLevels, nowMillis: number): boolean }
