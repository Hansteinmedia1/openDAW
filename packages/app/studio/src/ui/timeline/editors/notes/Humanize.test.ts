import {describe, expect, it} from "vitest"
import {Humanize} from "./Humanize"

const grid = (count: number): ReadonlyArray<Humanize.Note> =>
    Array.from({length: count}, (_, index) => ({position: 960 + index * 240, velocity: 0.6}))

describe("Humanize", () => {
    it("moves notes off the grid, but never further than asked", () => {
        const notes = grid(200)
        const result = Humanize.apply(notes, {timing: 16, velocity: 0.1, seed: 7})
        const shifts = result.map(({position}, index) => position - notes[index].position)
        expect(shifts.every(shift => Math.abs(shift) <= 16)).toBe(true)
        expect(shifts.filter(shift => shift !== 0).length).toBeGreaterThan(150)
        expect(shifts.some(shift => shift < 0) && shifts.some(shift => shift > 0)).toBe(true)
        expect(Math.abs(shifts.reduce((sum, shift) => sum + shift, 0) / shifts.length)).toBeLessThan(2)
    })
    it("varies the velocity within the range and keeps it audible", () => {
        const result = Humanize.apply(grid(200), {timing: 0, velocity: 0.1, seed: 7})
        expect(result.every(({velocity}) => Math.abs(velocity - 0.6) <= 0.1 + 1e-9)).toBe(true)
        expect(new Set(result.map(({velocity}) => velocity.toFixed(3))).size).toBeGreaterThan(50)
        const quiet = Humanize.apply([{position: 0, velocity: 0.02}], {timing: 0, velocity: 0.5, seed: 3})
        expect(quiet[0].velocity).toBeGreaterThanOrEqual(0.01)
    })
    it("gives the same result for the same seed and another one for another seed", () => {
        const options = {timing: 16, velocity: 0.1, seed: 11}
        expect(Humanize.apply(grid(50), options)).toEqual(Humanize.apply(grid(50), options))
        expect(Humanize.apply(grid(50), options)).not.toEqual(Humanize.apply(grid(50), {...options, seed: 12}))
    })
    it("keeps notes that are struck together close to each other", () => {
        const chords = Array.from({length: 100}, (_, index) => [0, 1, 2].map(() => ({position: 960 + index * 960, velocity: 0.6}))).flat()
        const result = Humanize.apply(chords, {timing: 20, velocity: 0, seed: 5})
        const widths = Array.from({length: 100}, (_, index) => {
            const positions = result.slice(index * 3, index * 3 + 3).map(({position}) => position)
            return Math.max(...positions) - Math.min(...positions)
        })
        expect(Math.max(...widths)).toBeLessThanOrEqual(10)
        expect(widths.some(width => width > 0)).toBe(true)
    })
    it("does not move a note before the start", () => {
        const result = Humanize.apply(Array.from({length: 50}, () => ({position: 0, velocity: 0.5})), {timing: 30, velocity: 0, seed: 1})
        expect(result.every(({position}) => position >= 0)).toBe(true)
    })
    it("turns milliseconds into pulses at the tempo", () => {
        expect(Humanize.options({milliseconds: 12.5, velocity: 0.1}, 120, 1).timing).toBeCloseTo(24)
    })
    it("changes nothing when both ranges are zero", () => {
        expect(Humanize.apply(grid(20), {timing: 0, velocity: 0, seed: 9})).toEqual(grid(20))
    })
})
