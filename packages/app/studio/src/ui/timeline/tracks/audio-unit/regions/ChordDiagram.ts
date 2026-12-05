import {int, isDefined, Nullable} from "@opendaw/lib-std"

// A region label such as "Am7 [x02010]" carries a guitar chord: the name and one fret per string, lowest string first
// ("x" = not played, "0" = open). The region then shows the name as its label and the chord diagram as its content,
// drawn like a common chord box turned 90 degrees counterclockwise: nut on the left, highest string on top.
export namespace ChordDiagram {
    export type Chord = { name: string, frets: ReadonlyArray<Nullable<int>> }
    export type Window = { first: int, count: int }

    const Pattern = /^(.*?)\s*\[([xX0-9]{6})]$/
    const MinFrets = 4
    export const Color = "rgba(255, 255, 255, 0.94)"

    export const parse = (label: string): Nullable<Chord> => {
        const match = Pattern.exec(label.trim())
        if (!isDefined(match)) {return null}
        return {
            name: match[1].trim(),
            frets: Array.from(match[2]).map(char => char === "x" || char === "X" ? null : Number(char))
        }
    }

    // The frets to show: from the nut when the chord fits there, else from its lowest fretted position
    export const window = ({frets}: Chord): Window => {
        const fretted = frets.filter((fret): fret is int => isDefined(fret) && fret > 0)
        if (fretted.length === 0) {return {first: 1, count: MinFrets}}
        const highest = Math.max(...fretted)
        if (highest <= MinFrets) {return {first: 1, count: MinFrets}}
        const lowest = Math.min(...fretted)
        return {first: lowest, count: Math.max(MinFrets, highest - lowest + 1)}
    }

    // All coordinates in canvas pixels. Draws into the centre of the box
    export const render = (context: CanvasRenderingContext2D, chord: Chord,
                           {x, y, width, height}: { x: number, y: number, width: number, height: number },
                           color: string, dpr: number): void => {
        const {first, count} = window(chord)
        const padding = 4 * dpr
        const numStrings = chord.frets.length
        // One unit is the distance between two strings. Width: marks, the frets, and room for a fret number
        const cellRatio = 1.25
        const unitsWide = 1.1 + count * cellRatio + (first > 1 ? 0.9 : 0.0)
        const unit = Math.min(
            (height - padding * 2) / (numStrings - 1 + 0.9),
            (width - padding * 2) / unitsWide,
            24 * dpr)
        if (unit < 2.5 * dpr) {return}
        const line = Math.max(1, Math.round(dpr))
        const boardHeight = unit * (numStrings - 1)
        const left = Math.round(x + (width - unitsWide * unit) / 2 + unit * 1.1)
        const top = Math.round(y + (height - boardHeight) / 2)
        const cell = unit * cellRatio
        const stringY = (index: int): number => Math.round(top + (numStrings - 1 - index) * unit)
        const fretX = (wire: int): number => Math.round(left + wire * cell)
        context.save()
        context.fillStyle = color
        context.strokeStyle = color
        context.lineWidth = line
        for (let index = 0; index < numStrings; index++) {
            context.fillRect(left, stringY(index) - (line >> 1), Math.round(count * cell), line)
        }
        for (let wire = 0; wire <= count; wire++) {
            const thick = wire === 0 && first === 1 ? line * 3 : line
            context.fillRect(fretX(wire) - (wire === 0 ? thick - line : 0), top - (line >> 1), thick, boardHeight + line)
        }
        const markX = left - unit * 0.62
        const markRadius = unit * 0.24
        chord.frets.forEach((fret, index) => {
            const centreY = stringY(index) + (line & 1) / 2
            if (!isDefined(fret)) {
                context.beginPath()
                context.moveTo(markX - markRadius, centreY - markRadius)
                context.lineTo(markX + markRadius, centreY + markRadius)
                context.moveTo(markX - markRadius, centreY + markRadius)
                context.lineTo(markX + markRadius, centreY - markRadius)
                context.stroke()
            } else if (fret === 0) {
                context.beginPath()
                context.arc(markX, centreY, markRadius, 0.0, Math.PI * 2.0)
                context.stroke()
            } else {
                context.beginPath()
                context.arc(left + (fret - first + 0.5) * cell, centreY, unit * 0.34, 0.0, Math.PI * 2.0)
                context.fill()
            }
        })
        if (first > 1) {
            context.textBaseline = "middle"
            context.textAlign = "left"
            context.font = `${Math.round(unit * 0.8)}px ${getComputedStyle(context.canvas).fontFamily}`
            context.fillText(`${first}`, fretX(count) + unit * 0.3, stringY(0))
        }
        context.restore()
    }
}
