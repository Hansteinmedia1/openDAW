import {describe, expect, it} from "vitest"
import {Option} from "@opendaw/lib-std"
import {PPQN} from "@opendaw/lib-dsp"
import {AudioRegionBox, AudioUnitBox, MarkerBox, NoteEventBox, NoteRegionBox, TrackBox} from "@opendaw/studio-boxes"
import {DawProjectImport} from "../dawproject/DawProjectImporter"
import {ReaperProject} from "./ReaperProject"
import {ReaperImport} from "./ReaperImport"

// Reaper 7 at 90 BPM in 3/4: a muted folder with an audio track (two takes, the second active), a track with a MIDI
// item (one muted note, a note left open) next to an audio item, a marker, a region and a video item
const rpp = `<REAPER_PROJECT 0.1 "7.38/macOS-arm64" 1752579532
  TEMPO 90 3 4 0
  MASTER_VOLUME 0.5 0 -1 -1 1
  MARKER 1 4 "Chorus" 0 0 1 B {A} 0
  MARKER 2 8 "Part \`B\`" 1 0 1 B {B} 0
  MARKER 2 12 "" 1
  MARKER 3 0 Intro 0 0 1 B {C} 0
  <TEMPOENVEX
    ACT 1 -1
  >
  <TRACK {1}
    NAME "Bus"
    VOLPAN 0.5 0 -1 -1 1
    MUTESOLO 1 0 0
    ISBUS 1 1
    <FXCHAIN
      <VST "VST: ReaEQ (Cockos)" reaeq.vst.dylib 0 "" 1919247729 ""
        cWVlcu5e7f4CAAAAAQ==
      >
    >
  >
  <TRACK {2}
    NAME "Field 'one'"
    VOLPAN 3 -0.5 -1 -1 1
    MUTESOLO 0 0 0
    ISBUS 2 -1
    <ITEM
      POSITION 2
      LENGTH 4
      LOOP 1
      FADEIN 1 1 0 1 0 0 0
      FADEOUT 1 0.5 0 1 0 0 0
      MUTE 1 0
      NAME first.wav
      VOLPAN 1 0 1 -1
      SOFFS 0
      PLAYRATE 1 1 0 -1 0 0.0025
      <SOURCE WAVE
        FILE "Media/first.wav"
      >
      TAKE SEL
      NAME "second take"
      VOLPAN 1 0 2 -1
      SOFFS 3
      PLAYRATE 0.5 0 0 -1 0 0.0025
      <SOURCE SECTION
        LENGTH 6
        STARTPOS 1
        <SOURCE WAVE
          FILE "C:\\Audio\\second.wav"
        >
      >
    >
  >
  <TRACK {3}
    NAME ""
    VOLPAN 1 0 -1 -1 1
    MUTESOLO 0 0 0
    ISBUS 0 0
    <ITEM
      POSITION 0
      LENGTH 4
      LOOP 1
      NAME "Riff"
      VOLPAN 1 0 1 -1
      SOFFS 0 0
      PLAYRATE 1 1 0 -1 0 0.0025
      <SOURCE MIDI
        HASDATA 1 480 QN
        E 0 90 3c 7f
        Em 240 90 40 60
        e 240 80 3c 00
        <X 0 0
          /wMFUmlmZg==
        >
        E 480 91 3e 40
        E 480 b0 7b 00
        IGNTEMPO 0 120 4 4
      >
    >
    <ITEM
      POSITION 6
      LENGTH 1
      LOOP 0
      NAME "Missing"
      SOFFS 0
      PLAYRATE 1 1 0 -1 0 0.0025
      <SOURCE WAVE
        FILE "gone.wav"
      >
    >
    <ITEM
      POSITION 2
      LENGTH 4
      NAME "Layer"
      <SOURCE MIDI
        HASDATA 1 960 QN
        E 0 90 30 40
        E 960 80 30 00
      >
    >
    <ITEM
      POSITION 8
      LENGTH 1
      <SOURCE VIDEO
        FILE "clip.mp4"
      >
    >
  >
>`

const wav = (seconds: number): ArrayBuffer => {
    const frames = seconds * 8000
    const view = new DataView(new ArrayBuffer(44 + frames * 2))
    const text = (offset: number, value: string) => Array.from(value).forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)))
    text(0, "RIFF"); view.setUint32(4, 36 + frames * 2, true); text(8, "WAVEfmt ")
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
    view.setUint32(24, 8000, true); view.setUint32(28, 16000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true)
    text(36, "data"); view.setUint32(40, frames * 2, true)
    return view.buffer
}

describe("ReaperProject", () => {
    const project = ReaperProject.parse(rpp)

    it("splits lines at spaces and keeps quoted text in any of the three quotes", () => {
        expect(ReaperProject.tokenize(`MARKER 2 8.5 "Part \`B\`" 'it "is"' \`a 'b'\` "" 1`))
            .toEqual(["MARKER", "2", "8.5", "Part `B`", "it \"is\"", "a 'b'", "", "1"])
    })

    it("reads tempo, signature, master volume and markers without region ends", () => {
        expect([project.version, project.bpm, project.numerator, project.denominator, project.masterVolume])
            .toEqual(["7.38/macOS-arm64", 90, 3, 4, 0.5])
        expect(project.markers).toEqual([{time: 0, name: "Intro"}, {time: 4, name: "Chorus"}, {time: 8, name: "Part `B`"}])
    })

    it("drops an empty folder track and hands its volume and mute to the tracks inside", () => {
        expect(project.tracks.map(track => track.name)).toEqual(["Field 'one'", ""])
        expect([project.tracks[0].volume, project.tracks[0].pan, project.tracks[0].mute]).toEqual([1.5, -0.5, true])
        expect(project.tracks[1].mute).toBe(false)
    })

    it("takes the selected take and adds the section start to the offset", () => {
        const item = project.tracks[0].items[0]
        expect([item.name, item.position, item.length, item.mute, item.loop, item.gain, item.offset, item.rate])
            .toEqual(["second take", 2, 4, true, true, 2, 3, 0.5])
        expect([item.fadeIn, item.fadeOut]).toEqual([1, 0.5])
        expect(item.source).toEqual({type: "audio", file: "C:\\Audio\\second.wav", sectionStart: 1})
    })

    it("reads notes in quarters, skips muted ones and ends open ones with the source", () => {
        const source = project.tracks[1].items[0].source as ReaperProject.NoteSource
        expect(source.length).toBe(3)
        expect(source.notes).toEqual([
            {time: 0, duration: 1, key: 60, velocity: 1},
            {time: 2, duration: 1, key: 62, velocity: 64 / 127}
        ])
    })

    it("names what it leaves out", () => {
        expect(project.warnings).toEqual(["Track effects are not imported", "Video items are skipped"])
    })

    it("rejects other text", () => {
        expect(() => ReaperProject.parse("<Ableton>")).toThrow()
    })
})

describe("ReaperImport", () => {
    it("measures a wav file without decoding it", () => {
        expect(ReaperImport.wavDuration(wav(10)).unwrap()).toBe(10)
        expect(ReaperImport.wavDuration(new ArrayBuffer(64)).isEmpty()).toBe(true)
    })

    it("integrates held and gradual tempo points", () => {
        const map = ReaperImport.tempoMap({
            ...ReaperProject.parse(rpp),
            tempo: [{time: 0, bpm: 60, gradual: false}, {time: 10, bpm: 120, gradual: true}, {time: 20, bpm: 60, gradual: false}]
        })
        expect([map.quarters(5), map.quarters(10), map.quarters(20), map.quarters(26)]).toEqual([5, 10, 25, 31])
        expect([map.bpm(5), map.bpm(15), map.bpm(30)]).toEqual([60, 90, 60])
        expect([map.changesWithin(0, 9), map.changesWithin(8, 12), map.changesWithin(12, 14), map.changesWithin(21, 30)])
            .toEqual([false, true, true, false])
    })

    it("imports tracks, regions, notes, markers, item gain and fades into a skeleton", async () => {
        const asked: Array<string> = []
        const {project, resources, warnings, complete} = await ReaperImport.toDawProject(ReaperProject.parse(rpp), async file => {
            asked.push(file)
            return file.endsWith("second.wav") ? Option.wrap({buffer: wav(10), durationInSeconds: 10}) : Option.None
        })
        const {skeleton, audioIds} = await DawProjectImport.read(project, resources)
        complete(skeleton.boxGraph)
        const {boxGraph, mandatoryBoxes: {timelineBox}} = skeleton
        expect(asked).toEqual(["C:\\Audio\\second.wav", "gone.wav"])
        expect(audioIds.length).toBe(1)
        expect([timelineBox.bpm.getValue(), timelineBox.signature.nominator.getValue(), timelineBox.signature.denominator.getValue()])
            .toEqual([90, 3, 4])
        const units = boxGraph.boxes().filter(box => box instanceof AudioUnitBox)
            .sort((unitA, unitB) => unitA.index.getValue() - unitB.index.getValue())
        expect(units.length).toBe(4)
        expect(units[0].mute.getValue()).toBe(true)
        expect(units[0].volume.getValue()).toBeCloseTo(20 * Math.log10(1.5), 4)
        expect(units[0].panning.getValue()).toBeCloseTo(-0.5, 6)
        // 90 BPM: 1.5 quarters a second. Half speed: the 10 s file spans 20 s = 30 quarters, offset (3 + 1) s / 0.5 = 12 quarters
        const audio = boxGraph.boxes().filter(box => box instanceof AudioRegionBox)
        expect(audio.length).toBe(1)
        expect([audio[0].label.getValue(), audio[0].mute.getValue()]).toEqual(["second take", true])
        expect([audio[0].position.getValue(), audio[0].duration.getValue(), audio[0].loopOffset.getValue(), audio[0].loopDuration.getValue()])
            .toEqual([3, 6, 12, 30].map(quarters => quarters * PPQN.Quarter))
        expect(audio[0].gain.getValue()).toBeCloseTo(20 * Math.log10(2), 4)
        expect([audio[0].fading.in.getValue(), audio[0].fading.out.getValue()]).toEqual([1.5 * PPQN.Quarter, 0.75 * PPQN.Quarter])
        // Items that overlap on a Reaper track go to separate rows of the same audio unit
        const notes = boxGraph.boxes().filter(box => box instanceof NoteRegionBox)
            .sort((regionA, regionB) => regionA.position.getValue() - regionB.position.getValue())
        expect(notes.map(box => box.label.getValue())).toEqual(["Riff", "Layer"])
        const rows = notes.map(box => box.regions.targetVertex.unwrap().box as TrackBox)
        expect(rows[0]).not.toBe(rows[1])
        expect(rows[0].target.targetVertex.unwrap().box).toBe(rows[1].target.targetVertex.unwrap().box)
        expect([notes[0].label.getValue(), notes[0].position.getValue(), notes[0].duration.getValue(), notes[0].loopDuration.getValue()])
            .toEqual(["Riff", 0, 6 * PPQN.Quarter, 3 * PPQN.Quarter])
        expect(boxGraph.boxes().filter(box => box instanceof NoteEventBox)
            .map(box => [box.position.getValue(), box.pitch.getValue()]).sort((noteA, noteB) => noteA[0] - noteB[0] || noteA[1] - noteB[1]))
            .toEqual([[0, 48], [0, 60], [2 * PPQN.Quarter, 62]])
        expect(boxGraph.boxes().filter(box => box instanceof MarkerBox)
            .map(box => [box.position.getValue(), box.label.getValue()]).sort((markerA, markerB) => Number(markerA[0]) - Number(markerB[0])))
            .toEqual([[0, "Intro"], [6 * PPQN.Quarter, "Chorus"], [12 * PPQN.Quarter, "Part `B`"]])
        expect(warnings).toEqual([
            "Track effects are not imported", "Video items are skipped", "gone.wav: audio file not found, its items are skipped"
        ])
    })
})
