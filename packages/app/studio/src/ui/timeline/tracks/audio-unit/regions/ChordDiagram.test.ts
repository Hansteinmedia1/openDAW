import {describe, expect, it} from "vitest"
import {ChordDiagram} from "@/ui/timeline/tracks/audio-unit/regions/ChordDiagram"

describe("ChordDiagram", () => {
    it("reads the name and one fret per string from a label", () => {
        expect(ChordDiagram.parse("Am(add9) [x0221x]")).toEqual({name: "Am(add9)", frets: [null, 0, 2, 2, 1, null]})
        expect(ChordDiagram.parse("  E7/G#  [0201XX] ")).toEqual({name: "E7/G#", frets: [0, 2, 0, 1, null, null]})
        expect(ChordDiagram.parse("[320003]")).toEqual({name: "", frets: [3, 2, 0, 0, 0, 3]})
    })
    it("leaves ordinary labels alone", () => {
        expect(ChordDiagram.parse("Strophe 1")).toBeNull()
        expect(ChordDiagram.parse("Take [3]")).toBeNull()
        expect(ChordDiagram.parse("Am [x0221]")).toBeNull()
        expect(ChordDiagram.parse("Am [x0221x] late")).toBeNull()
        expect(ChordDiagram.parse("")).toBeNull()
    })
    it("shows four frets from the nut when the chord fits there", () => {
        expect(ChordDiagram.window({name: "A(add9)", frets: [null, 0, 2, 4, 2, 0]})).toEqual({first: 1, count: 4})
        expect(ChordDiagram.window({name: "open", frets: [0, 0, 0, 0, 0, 0]})).toEqual({first: 1, count: 4})
    })
    it("starts at the lowest fretted position higher up the neck", () => {
        expect(ChordDiagram.window({name: "Bm", frets: [null, 2, 4, 4, 3, 2]})).toEqual({first: 1, count: 4})
        expect(ChordDiagram.window({name: "C#m", frets: [null, 4, 6, 6, 5, 4]})).toEqual({first: 4, count: 4})
        expect(ChordDiagram.window({name: "wide", frets: [null, 3, 5, 7, 8, null]})).toEqual({first: 3, count: 6})
    })
})
