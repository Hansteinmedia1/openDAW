import {AudioUnitType, Colors} from "@opendaw/studio-enums"
import {TrackType} from "../timeline/TrackType"
import {Color} from "@opendaw/lib-std"

export namespace ColorCodes {
    export const forAudioType = (type?: AudioUnitType): Color => {
        switch (type) {
            case AudioUnitType.Output:
                return Colors.blue
            case AudioUnitType.Aux:
                return Colors.purple
            case AudioUnitType.Bus:
                return Colors.orange
            case AudioUnitType.Instrument:
                return Colors.green
            default:
                return Colors.dark
        }
    }

    export const forTrackType = (type?: TrackType): number => {
        switch (type) {
            case TrackType.Audio:
                return 204
            case TrackType.Notes:
                return 40
            case TrackType.Value:
                return 176
            default:
                return 0
        }
    }

    // Shades around the hue of note tracks, so neighbouring note tracks can be told apart
    export const Amber: ReadonlyArray<{ label: string, hue: number }> = [
        {label: "Copper", hue: 12}, {label: "Orange", hue: 22}, {label: "Amber", hue: 31},
        {label: "Ochre", hue: 40}, {label: "Gold", hue: 49}, {label: "Straw", hue: 57}
    ]
    const AmberOrder: ReadonlyArray<number> = [3, 5, 0, 2, 4, 1]

    export const forNoteTrack = (index: number): number =>
        Amber[AmberOrder[Math.max(0, index) % AmberOrder.length]].hue
}