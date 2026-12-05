import {clamp, int, Random, unitValue} from "@opendaw/lib-std"
import {bpm, ppqn, PPQN} from "@opendaw/lib-dsp"
import type {NoteEventBox} from "@opendaw/studio-boxes"

// Moves notes slightly off the grid and varies how hard they are struck, the way a player would
export namespace Humanize {
    export type Note = { position: ppqn, velocity: unitValue }
    // timing: largest shift in pulses, velocity: largest change (0...1). The same seed gives the same result
    export type Options = { timing: ppqn, velocity: unitValue, seed: int }
    export type Strength = { label: string, milliseconds: number, velocity: unitValue }
    export const Strengths: ReadonlyArray<Strength> = [
        {label: "Light", milliseconds: 6, velocity: 0.05},
        {label: "Medium", milliseconds: 12, velocity: 0.09},
        {label: "Strong", milliseconds: 22, velocity: 0.15}
    ]
    // Notes struck together share most of their shift, so a chord stays a chord
    const Shared = 0.75
    const MinVelocity = 0.01

    export const options = ({milliseconds, velocity}: Omit<Strength, "label">, tempo: bpm,
                            seed: int = Math.floor(Math.random() * 0x7FFFFFFF)): Options =>
        ({timing: PPQN.secondsToPulses(milliseconds / 1000.0, tempo), velocity, seed})

    export const apply = (notes: ReadonlyArray<Note>, {timing, velocity, seed}: Options): ReadonlyArray<Note> => {
        const random = Random.create(seed)
        const spread = (): number => random.uniform() + random.uniform() - 1.0
        const strokes = new Map<ppqn, number>()
        return notes.map(note => {
            const stroke = strokes.get(note.position) ?? spread()
            strokes.set(note.position, stroke)
            const shift = (stroke * Shared + spread() * (1.0 - Shared)) * timing
            return {
                position: Math.max(0, Math.round(note.position + shift)),
                velocity: clamp(note.velocity + spread() * velocity, MinVelocity, 1.0)
            }
        })
    }

    // Must run inside an editing transaction
    export const modify = (boxes: ReadonlyArray<NoteEventBox>, options: Options): void => {
        const sorted = boxes.toSorted((boxA, boxB) => boxA.position.getValue() - boxB.position.getValue()
            || boxA.pitch.getValue() - boxB.pitch.getValue())
        apply(sorted.map(box => ({position: box.position.getValue(), velocity: box.velocity.getValue()})), options)
            .forEach(({position, velocity}, index) => {
                sorted[index].position.setValue(position)
                sorted[index].velocity.setValue(velocity)
            })
    }
}
