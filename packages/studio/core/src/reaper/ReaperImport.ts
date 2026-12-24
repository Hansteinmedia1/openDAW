import {isDefined, Option, panic, UUID} from "@opendaw/lib-std"
import {Xml} from "@opendaw/lib-xml"
import {gainToDb, PPQN} from "@opendaw/lib-dsp"
import {BoxGraph} from "@opendaw/lib-box"
import {AudioRegionBox, NoteRegionBox} from "@opendaw/studio-boxes"
import {
    ApplicationSchema,
    ArrangementSchema,
    AudioSchema,
    AutomationTargetSchema,
    ChannelRole,
    ChannelSchema,
    ClipSchema,
    ClipsSchema,
    FileReferenceSchema,
    Interpolation,
    LanesSchema,
    MarkerSchema,
    MarkersSchema,
    NoteSchema,
    NotesSchema,
    ParameterEncoder,
    PointsSchema,
    ProjectSchema,
    RealParameterSchema,
    RealPointSchema,
    TimeSignatureParameterSchema,
    TimeUnit,
    TrackSchema,
    TransportSchema,
    Unit,
    WarpSchema,
    WarpsSchema
} from "@opendaw/lib-dawproject"
import {DawProject} from "../dawproject/DawProject"
import {ReaperProject} from "./ReaperProject"

export namespace ReaperImport {
    export type AudioFile = { buffer: ArrayBuffer, durationInSeconds: number }
    export type FileResolver = (file: string) => Promise<Option<AudioFile>>
    export type Result = {
        project: ProjectSchema, resources: DawProject.ResourceProvider, warnings: ReadonlyArray<string>
        complete: (boxGraph: BoxGraph) => void
    }
    type Region = { label: string, gain: number, fadeIn: number, fadeOut: number }
    const MaxVolume = 2.0
    const Label = /^reaper-item-(\d+)$/

    // Quarter notes at a time in seconds: tempo points hold their tempo or ramp linearly in time to the next one
    export const tempoMap = (project: ReaperProject.Project) => {
        const points = project.tempo.length === 0 ? [{time: 0.0, bpm: project.bpm, gradual: false}] : project.tempo
        const span = (index: number, seconds: number): number => {
            const point = points[index]
            const next = points.at(index + 1)
            if (!point.gradual || !isDefined(next) || next.time <= point.time) {return point.bpm * seconds / 60.0}
            const bpmAtEnd = point.bpm + (next.bpm - point.bpm) * seconds / (next.time - point.time)
            return (point.bpm + bpmAtEnd) * 0.5 * seconds / 60.0
        }
        const indexAt = (seconds: number): number =>
            Math.max(0, points.findLastIndex(point => point.time <= seconds))
        const quarters = (seconds: number): number => {
            const index = indexAt(seconds)
            let sum = points[0].bpm * Math.min(seconds, points[0].time) / 60.0
            for (let segment = 0; segment < index; segment++) {sum += span(segment, points[segment + 1].time - points[segment].time)}
            return sum + span(index, Math.max(0.0, seconds - points[index].time))
        }
        const bpm = (seconds: number): number => {
            const index = indexAt(seconds)
            const point = points[index]
            const next = points.at(index + 1)
            if (!point.gradual || !isDefined(next) || next.time <= point.time || seconds <= point.time) {return point.bpm}
            return point.bpm + (next.bpm - point.bpm) * (seconds - point.time) / (next.time - point.time)
        }
        const changesWithin = (from: number, to: number): boolean => points.some((point, index) =>
            (point.time > from && point.time < to && point.bpm !== points[Math.max(0, index - 1)].bpm)
            || (point.gradual && point.time < to && (points.at(index + 1)?.time ?? point.time) > from
                && (points.at(index + 1)?.bpm ?? point.bpm) !== point.bpm))
        return {points, quarters, bpm, changesWithin}
    }

    export const wavDuration = (buffer: ArrayBuffer): Option<number> => {
        const view = new DataView(buffer)
        if (view.byteLength < 12 || view.getUint32(8, true) !== 0x45564157) {return Option.None}
        let bytesPerSecond = 0
        for (let offset = 12; offset + 8 <= view.byteLength;) {
            const id = view.getUint32(offset, true)
            const size = view.getUint32(offset + 4, true)
            if (id === 0x20746d66) {
                bytesPerSecond = view.getUint32(offset + 12, true) * view.getUint16(offset + 20, true)
            } else if (id === 0x61746164) {
                const available = view.byteLength - offset - 8
                return bytesPerSecond > 0 ? Option.wrap(Math.min(size, available) / bytesPerSecond) : Option.None
            }
            offset += 8 + ((size + 1) & ~1)
        }
        return Option.None
    }

    export const toDawProject = async (reaper: ReaperProject.Project, resolveFile: FileResolver): Promise<Result> => {
        const warnings = [...reaper.warnings]
        const tempo = tempoMap(reaper)
        const resources: Array<DawProject.Resource> = []
        const regions: Array<Region> = []
        const files = new Map<string, Option<{ path: string, durationInSeconds: number }>>()
        const fileName = (file: string): string => file.split(/[\\/]/).at(-1) ?? file
        const resolve = async (file: string): Promise<Option<{ path: string, durationInSeconds: number }>> => {
            const known = files.get(file)
            if (isDefined(known)) {return known}
            const name = fileName(file)
            const entry = await (await resolveFile(file)).match<Promise<Option<{ path: string, durationInSeconds: number }>>>({
                none: async () => {
                    warnings.push(`${name}: audio file not found, its items are skipped`)
                    return Option.None
                },
                some: async ({buffer, durationInSeconds}) => {
                    const path = `samples/${resources.length}/${name}`
                    resources.push({uuid: await UUID.sha256(buffer), path, name, buffer})
                    return Option.wrap({path, durationInSeconds})
                }
            })
            files.set(file, entry)
            return entry
        }
        const writeClip = async (item: ReaperProject.Item): Promise<Option<ClipSchema>> => {
            const {position, length, rate, source} = item
            const time = tempo.quarters(position)
            const duration = tempo.quarters(position + length) - time
            const quartersPerSecond = tempo.bpm(position) / 60.0
            const frame = (playStart: number, contentLength: number) => {
                regions.push({
                    label: item.name, gain: item.gain,
                    fadeIn: item.fadeIn * quartersPerSecond, fadeOut: item.fadeOut * quartersPerSecond
                })
                const looped = item.loop && contentLength > 0.0
                return {
                    name: `reaper-item-${regions.length - 1}`, time, duration, contentTimeUnit: TimeUnit.BEATS, enable: !item.mute,
                    playStart: looped ? playStart % contentLength : playStart,
                    loopStart: looped ? 0.0 : undefined, loopEnd: looped ? contentLength : undefined
                }
            }
            if (source.type === "notes") {
                const scale = (isDefined(source.bpm) ? quartersPerSecond * 60.0 / source.bpm : 1.0) / rate
                const playStart = (item.offsetInQuarters ?? item.offset * (isDefined(source.bpm) ? source.bpm / 60.0 : quartersPerSecond)) * scale
                return Option.wrap(Xml.element({
                    ...frame(playStart, source.length * scale), content: [Xml.element({
                        notes: source.notes.map(note => Xml.element({
                            time: note.time * scale, duration: note.duration * scale, channel: 0, key: note.key,
                            vel: note.velocity, rel: note.velocity
                        }, NoteSchema))
                    }, NotesSchema)]
                }, ClipSchema))
            }
            if (tempo.changesWithin(position, position + length)) {
                warnings.push("Audio items across a tempo change follow the tempo")
            }
            return (await resolve(source.file)).map(({path, durationInSeconds}) => {
                const fileLength = durationInSeconds / rate * quartersPerSecond
                return Xml.element({
                    ...frame((item.offset + source.sectionStart) / rate * quartersPerSecond, fileLength), content: [Xml.element({
                        contentTimeUnit: "seconds",
                        content: [Xml.element({
                            channels: 2, sampleRate: 44100, duration: durationInSeconds, algorithm: "repitch",
                            file: Xml.element({path, external: false}, FileReferenceSchema)
                        }, AudioSchema)],
                        warps: [
                            Xml.element({time: 0.0, contentTime: 0.0}, WarpSchema),
                            Xml.element({time: fileLength, contentTime: durationInSeconds}, WarpSchema)
                        ]
                    }, WarpsSchema)]
                }, ClipSchema)
            })
        }
        const structure: Array<TrackSchema> = []
        const lanes: Array<LanesSchema> = []
        const writeTrack = async (track: ReaperProject.Track, name: string, type: "audio" | "notes",
                                  items: ReadonlyArray<ReaperProject.Item>): Promise<void> => {
            const index = structure.length
            const rows: Array<{ end: number, clips: Array<ClipSchema> }> = []
            for (const item of [...items].sort((itemA, itemB) => itemA.position - itemB.position)) {
                (await writeClip(item)).ifSome(schema => {
                    const row = rows.find(candidate => candidate.end <= item.position + 1e-9)
                    if (isDefined(row)) {
                        row.end = item.position + item.length
                        row.clips.push(schema)
                    } else {
                        rows.push({end: item.position + item.length, clips: [schema]})
                    }
                })
            }
            if (rows.length === 0) {rows.push({end: 0.0, clips: []})}
            if (track.volume > MaxVolume) {warnings.push(`${name}: volume lowered to +6 dB`)}
            structure.push(Xml.element({
                id: `track-${index}`, name, contentType: type, loaded: true,
                channel: Xml.element({
                    id: `channel-${index}`, role: ChannelRole.REGULAR, audioChannels: 2, destination: "master-channel",
                    volume: ParameterEncoder.linear(`volume-${index}`, Math.min(MaxVolume, track.volume), 0.0, MaxVolume, "Volume"),
                    pan: ParameterEncoder.normalized(`pan-${index}`, (Math.max(-1.0, Math.min(1.0, track.pan)) + 1.0) / 2.0, 0.0, 1.0, "Pan"),
                    mute: ParameterEncoder.bool(`mute-${index}`, track.mute, "Mute")
                }, ChannelSchema)
            }, TrackSchema))
            lanes.push(Xml.element({id: `lanes-${index}`, track: `track-${index}`, lanes: rows.map(({clips}) => Xml.element({clips}, ClipsSchema))}, LanesSchema))
        }
        for (const [index, track] of reaper.tracks.entries()) {
            const name = track.name.length > 0 ? track.name : `Track ${index + 1}`
            const audio = track.items.filter(item => item.source.type === "audio")
            const notes = track.items.filter(item => item.source.type === "notes")
            if (audio.length > 0 || notes.length === 0) {await writeTrack(track, name, "audio", audio)}
            if (notes.length > 0) {await writeTrack(track, audio.length > 0 ? `${name} (MIDI)` : name, "notes", notes)}
        }
        structure.push(Xml.element({
            id: "master-track", name: "Master", contentType: "audio notes", loaded: true,
            channel: Xml.element({
                id: "master-channel", role: ChannelRole.MASTER, audioChannels: 2,
                volume: ParameterEncoder.linear("master-volume", Math.min(MaxVolume, reaper.masterVolume), 0.0, MaxVolume, "Volume")
            }, ChannelSchema)
        }, TrackSchema))
        const tempoChanges = tempo.points.some(point => point.bpm !== tempo.points[0].bpm)
        if (tempo.points.some((point, index) => point.gradual && (tempo.points.at(index + 1)?.bpm ?? point.bpm) !== point.bpm)) {
            warnings.push("Gradual tempo changes are approximated")
        }
        const schema = Xml.element({
            version: "1.0",
            application: Xml.element({name: "REAPER", version: reaper.version}, ApplicationSchema),
            transport: Xml.element({
                tempo: Xml.element({id: "tempo", value: tempo.points[0].bpm, unit: Unit.BPM}, RealParameterSchema),
                timeSignature: Xml.element({numerator: reaper.numerator, denominator: reaper.denominator},
                    TimeSignatureParameterSchema)
            }, TransportSchema),
            structure,
            arrangement: Xml.element({
                id: "arrangement",
                tempoAutomation: tempoChanges ? Xml.element({
                    unit: Unit.BPM,
                    target: Xml.element({parameter: "tempo"}, AutomationTargetSchema),
                    points: tempo.points.map(point => Xml.element({
                        time: tempo.quarters(point.time), value: point.bpm,
                        interpolation: point.gradual ? Interpolation.LINEAR : Interpolation.HOLD
                    }, RealPointSchema))
                }, PointsSchema) : undefined,
                markers: reaper.markers.length === 0 ? undefined : Xml.element({
                    marker: reaper.markers.map(({time, name}) =>
                        Xml.element({time: tempo.quarters(time), name: name.length > 0 ? name : undefined}, MarkerSchema))
                }, MarkersSchema),
                lanes: Xml.element({id: "lanes", timeUnit: TimeUnit.BEATS, lanes}, LanesSchema)
            }, ArrangementSchema)
        }, ProjectSchema)
        const project = Xml.parse(new XMLSerializer().serializeToString(Xml.toElement("Project", schema)), ProjectSchema)
        // The DAWproject path carries neither item gain nor fades: clips travel under a key and get them afterwards
        const complete = (boxGraph: BoxGraph): void => {
            boxGraph.beginTransaction()
            boxGraph.boxes().forEach(box => {
                if (!(box instanceof AudioRegionBox) && !(box instanceof NoteRegionBox)) {return}
                const match = Label.exec(box.label.getValue())
                const region = isDefined(match) ? regions.at(Number(match[1])) : undefined
                if (!isDefined(region)) {return}
                box.label.setValue(region.label)
                if (!(box instanceof AudioRegionBox)) {return}
                box.gain.setValue(gainToDb(Math.max(1e-5, region.gain)))
                const length = box.duration.getValue()
                const scale = Math.min(1.0, length / Math.max(1e-9, (region.fadeIn + region.fadeOut) * PPQN.Quarter))
                box.fading.in.setValue(region.fadeIn * PPQN.Quarter * scale)
                box.fading.out.setValue(region.fadeOut * PPQN.Quarter * scale)
            })
            boxGraph.endTransaction()
        }
        return {
            project, warnings, complete, resources: {
                fromPath: (path: string): DawProject.Resource =>
                    resources.find(resource => resource.path === path) ?? panic(`Resource '${path}' not found`),
                fromUUID: (uuid: UUID.Bytes): DawProject.Resource =>
                    resources.find(resource => UUID.equals(resource.uuid, uuid)) ?? panic("Resource not found")
            }
        }
    }
}
