import {asInstanceOf, byte, int, isDefined, isInstanceOf, Nullable, panic, UUID} from "@opendaw/lib-std"
import {VideoWindow} from "@/ui/video-window/VideoWindow"
import {Box} from "@opendaw/lib-box"
import {Interpolation, ppqn, PPQN, TimeBase} from "@opendaw/lib-dsp"
import {
    AudioFileBox,
    AudioRegionBox,
    AudioUnitBox,
    MarkerBox,
    NoteEventBox,
    NoteEventCollectionBox,
    NoteRegionBox,
    SoundfontFileBox,
    TrackBox,
    ValueEventBox,
    ValueEventCollectionBox
} from "@opendaw/studio-boxes"
import {AudioUnitType} from "@opendaw/studio-enums"
import {LinkSync} from "@/link/LinkSync"
import {ServerProjects} from "@/project/ServerProjects"
import {WatchPulse} from "@/pulse/WatchPulse"
import {Lines} from "@/lines/Lines"
import {DeviceBoxUtils, InstrumentBox, InstrumentFactories, InterpolationFieldAdapter, MetaData, TrackType} from "@opendaw/studio-adapters"
import {AudioContentFactory, EffectFactories} from "@opendaw/studio-core"
import {StudioService} from "@/service/StudioService"
import {Humanize} from "@/ui/timeline/editors/notes/Humanize"

// Lets an automated participant (a headless browser in a live room) read the open project and add content to it
export namespace AgentBridge {
    export type NoteInfo = { position: ppqn, duration: ppqn, pitch: int, velocity: number }
    export type RegionInfo = {
        uuid: string, type: "audio" | "notes", label: string, position: ppqn, duration: ppqn
        loopOffset: ppqn, loopDuration: ppqn, mute: boolean, hue: number
        file: Nullable<{ uuid: string, name: string }>, notes: Nullable<int>
    }
    export type TrackInfo = { uuid: string, type: "audio" | "notes", regions: ReadonlyArray<RegionInfo> }
    export type UnitInfo = {
        uuid: string, label: string, instrument: string, mute: boolean, tracks: ReadonlyArray<TrackInfo>
    }
    export type ProjectInfo = {
        name: string, bpm: number, signature: [int, int], pulsesPerQuarter: int
        units: ReadonlyArray<UnitInfo>, markers: ReadonlyArray<{ position: ppqn, label: string }>
    }
    export type AudioInfo = { sampleRate: number, numberOfFrames: int, pcm16: string }
    export type DrumSample = { note: byte, name: string, exclude: boolean, wav: string }
    export type DrumRegion = {
        position: ppqn, duration: ppqn, loopDuration: ppqn, label: string, notes: ReadonlyArray<NoteInfo>
    }
    // Field values of a device by name, nested ones by path: {"cutoff": 900, "oscillators.1.volume": -6}
    export type DeviceValues = Readonly<Record<string, number | string | boolean>>
    export type EffectPlan = { type: EffectFactories.AudioEffectKeys, label?: string, values?: DeviceValues }
    // How a new track sounds: a soundfont preset instead of the synthesizer, values of the instrument,
    // audio effects in order, and the channel volume in decibels
    export type SoundPlan = {
        soundfont?: { uuid: string, name: string, preset: int }
        values?: DeviceValues
        effects?: ReadonlyArray<EffectPlan>
        volume?: number
    }
    export type DrumPlan = {
        label: string, samples: ReadonlyArray<DrumSample>, regions: ReadonlyArray<DrumRegion>, sound?: SoundPlan
    }
    // A synthesizer or soundfont track with note regions (bass line, chords)
    export type NotePlan = { label: string, regions: ReadonlyArray<DrumRegion>, sound?: SoundPlan }
    // New tempo for the project: a fixed value, optionally followed by tempo changes, and audio regions to move
    export type TempoPlan = {
        bpm: number, events: ReadonlyArray<{ position: ppqn, bpm: number }>
        regions: ReadonlyArray<{ uuid: string, position: ppqn }>
    }
    export type Api = {
        describe(): Nullable<ProjectInfo>
        audio(fileUuid: string, sampleRate: number): Promise<AudioInfo>
        addDrums(plan: DrumPlan): Promise<string>
        addAudio(name: string, wav: string, position: ppqn): Promise<string>
        link(): LinkSync.Status
        addNotes(plan: NotePlan): string
        // Gives an existing instrument track another sound: instrument and effects are replaced, notes and regions stay
        setSound(unitUuid: string, sound: SoundPlan): void
        removeTrack(unitUuid: string): void
        // Replaces all markers of the timeline (song parts)
        setMarkers(markers: ReadonlyArray<{ position: ppqn, label: string }>): void
        // Colours all regions of a track (hue in degrees)
        setHue(unitUuid: string, hue: number): int
        // Moves the notes of a region off the grid and varies their velocity; returns the number of notes
        humanize(regionUuid: string, strength: { milliseconds: number, velocity: number }, seed: int): int
        importSoundfont(data: ArrayBuffer): Promise<{ uuid: string, name: string }>
        // Server projects: sign in, list areas and projects, open a shared project in its stored room, write it back
        server: {
            login(user: string, password: string, baseUrl?: string): Promise<ReadonlyArray<ServerProjects.Space>>
            projects(space: string): Promise<ReadonlyArray<{ uuid: string, name: string, modified: string }>>
            createSpace(name: string, members: ReadonlyArray<string>): Promise<ServerProjects.Space>
            upload(space: string): Promise<number>
            openShared(space: string, uuid: string): Promise<void>
            save(): Promise<number>
            copy(from: string, uuid: string, to: string, name?: string): Promise<{ uuid: string, name: string }>
            current(): Nullable<{ space: string, uuid: string, name: string }>
        }
        // The beat grid reported to the server for a paired watch, and the transport it is derived from
        pulse: {
            start(): Promise<boolean>
            stop(): void
            status(): WatchPulse.Status
            play(playing: boolean): void
            transport(): { position: ppqn, bpm: number, playing: boolean, time: number }
        }
        // Lines, the audio-reactive picture: show it, read what it draws, set its look, move a MIDI controller
        lines: {
            show(): void
            status(): Lines.Status
            settings(): Lines.Settings
            current(): Lines.Settings
            stored(): unknown
            setMode(mode: string): void
            setParam(key: string, value: number): void
            applyLook(name: string): void
            addTrack(): void
            learn(key: Nullable<string>): void
            controller(channel: number, controller: number, value: number): void
        }
        notes(regionUuid: string): ReadonlyArray<NoteInfo>
        // Video window for practising along: open/close and the last synchronised state
        video: { show(on: boolean): void, status(): typeof VideoWindow.status }
        setTempo(plan: TempoPlan): void
        toSeconds(positions: ReadonlyArray<ppqn>): ReadonlyArray<number>
    }

    export const install = (service: StudioService): void => {
        window.openDAWAgent = {
            describe: () => service.hasProfile ? describe(service) : null,
            audio: (fileUuid, sampleRate) => audio(service, fileUuid, sampleRate),
            addDrums: plan => addDrums(service, plan),
            addAudio: (name, wav, position) => addAudio(service, name, wav, position),
            link: () => LinkSync.status(),
            addNotes: plan => addNotes(service, plan),
            setSound: (unitUuid, sound) => setSound(service, unitUuid, sound),
            removeTrack: unitUuid => removeTrack(service, unitUuid),
            setHue: (unitUuid, hue) => setHue(service, unitUuid, hue),
            setMarkers: markers => setMarkers(service, markers),
            humanize: (regionUuid, strength, seed) => humanize(service, regionUuid, strength, seed),
            importSoundfont: data => service.soundfontService.importFile({arrayBuffer: data})
                .then(({uuid, name}) => ({uuid, name})),
            server: {
                login: (user, password, baseUrl = `${location.origin}/cloud`) =>
                    ServerProjects.login({baseUrl, username: user, appPassword: password}),
                projects: async space => (await ServerProjects.projects(space)).map(({uuid, entry}) =>
                    ({uuid: UUID.toString(uuid), name: entry.meta.name, modified: entry.meta.modified})),
                createSpace: (name, members) => ServerProjects.createSpace(name, members).then(async space => {
                    await ServerProjects.spaces()
                    return space
                }),
                upload: space => ServerProjects.upload(service, space),
                openShared: async (space, uuid) => {await ServerProjects.openShared(service, space, UUID.parse(uuid))},
                save: () => ServerProjects.saveShared(service),
                copy: (from, uuid, to, name) => ServerProjects.copy(from, uuid, to, name),
                current: () => ServerProjects.sharedProject().unwrapOrNull()
            },
            pulse: {
                start: () => WatchPulse.start(service),
                stop: () => WatchPulse.stop(),
                status: () => WatchPulse.status(),
                play: playing => {if (playing) {service.engine.play()} else {service.engine.stop(true)}},
                transport: () => ({
                    position: service.engine.position.getValue(), bpm: service.engine.bpm.getValue(),
                    playing: service.engine.isPlaying.getValue(), time: performance.timeOrigin + performance.now()
                })
            },
            lines: {
                show: () => service.switchScreen("lines"),
                status: () => Lines.getStatus(),
                settings: () => Lines.settings(),
                current: () => Lines.current(),
                stored: () => MetaData.read(service.project.rootBox, Lines.Origin),
                setMode: mode => Lines.setMode(mode),
                setParam: (key, value) => Lines.setParam(key, value),
                applyLook: name => Lines.applyLook(name),
                addTrack: () => Lines.addTrack(service),
                learn: key => Lines.learn(key),
                controller: (channel, controller, value) => Lines.controller(channel, controller, value)
            },
            notes: regionUuid => notes(service, regionUuid),
            setTempo: plan => setTempo(service, plan),
            video: {show: on => VideoWindow.visible.setValue(on), status: () => ({...VideoWindow.status})},
            toSeconds: positions => positions.map(position => service.project.tempoMap.ppqnToSeconds(position))
        }
    }

    const describe = (service: StudioService): ProjectInfo => {
        const {project, profile} = service
        const {rootBox, timelineBox} = project
        const bpm = timelineBox.bpm.getValue()
        // Audio regions that are not stretched keep their lengths in seconds: report everything in pulses
        const toPulses = (box: AudioRegionBox | NoteRegionBox, value: number): ppqn =>
            isInstanceOf(box, AudioRegionBox) && box.timeBase.getValue() === TimeBase.Seconds
                ? value * bpm / 60.0 * PPQN.Quarter : value
        const describeRegion = (box: AudioRegionBox | NoteRegionBox): RegionInfo => ({
            uuid: UUID.toString(box.address.uuid),
            type: isInstanceOf(box, AudioRegionBox) ? "audio" : "notes",
            label: box.label.getValue(),
            position: box.position.getValue(), duration: toPulses(box, box.duration.getValue()),
            loopOffset: toPulses(box, box.loopOffset.getValue()),
            loopDuration: toPulses(box, box.loopDuration.getValue()),
            mute: box.mute.getValue(), hue: box.hue.getValue(),
            file: isInstanceOf(box, AudioRegionBox)
                ? box.file.targetVertex.mapOr(({box: fileBox}) => ({
                    uuid: UUID.toString(fileBox.address.uuid),
                    name: asInstanceOf(fileBox, AudioFileBox).fileName.getValue()
                }), null)
                : null,
            notes: isInstanceOf(box, NoteRegionBox)
                ? box.events.targetVertex.mapOr(({box: collection}) =>
                    asInstanceOf(collection, NoteEventCollectionBox).events.pointerHub.incoming().length, 0)
                : null
        })
        const describeTrack = (trackBox: TrackBox): TrackInfo => ({
            uuid: UUID.toString(trackBox.address.uuid),
            type: trackBox.type.getValue() === TrackType.Audio ? "audio" : "notes",
            regions: trackBox.regions.pointerHub.incoming()
                .map(({box}) => box)
                .filter(box => isInstanceOf(box, AudioRegionBox) || isInstanceOf(box, NoteRegionBox))
                .map(describeRegion)
                .sort((regionA, regionB) => regionA.position - regionB.position)
        })
        const units = rootBox.audioUnits.pointerHub.incoming()
            .map(({box}) => asInstanceOf(box, AudioUnitBox))
            .filter(unit => unit.type.getValue() === AudioUnitType.Instrument)
            .sort((unitA, unitB) => unitA.index.getValue() - unitB.index.getValue())
            .map((unit): UnitInfo => {
                const input = unit.input.pointerHub.incoming().at(0)?.box
                return {
                    uuid: UUID.toString(unit.address.uuid),
                    label: DeviceBoxUtils.lookupLabelField(input).getValue(),
                    instrument: input?.name ?? "",
                    mute: unit.mute.getValue(),
                    tracks: unit.tracks.pointerHub.incoming()
                        .map(({box}) => asInstanceOf(box, TrackBox))
                        .filter(track => track.type.getValue() === TrackType.Audio
                            || track.type.getValue() === TrackType.Notes)
                        .sort((trackA, trackB) => trackA.index.getValue() - trackB.index.getValue())
                        .map(describeTrack)
                }
            })
        return {
            name: profile.meta.name,
            bpm,
            signature: [timelineBox.signature.nominator.getValue(), timelineBox.signature.denominator.getValue()],
            pulsesPerQuarter: PPQN.Quarter,
            units,
            markers: timelineBox.markerTrack.markers.pointerHub.incoming()
                .map(({box}) => asInstanceOf(box, MarkerBox))
                .map(box => ({position: box.position.getValue(), label: box.label.getValue()}))
                .sort((markerA, markerB) => markerA.position - markerB.position)
        }
    }

    // Mono, reduced to about the requested rate: enough for tempo and onset analysis outside the studio
    const audio = async (service: StudioService, fileUuid: string, sampleRate: number): Promise<AudioInfo> => {
        const data = await service.sampleManager.getAudioData(UUID.parse(fileUuid))
        const step = Math.max(1, Math.floor(data.sampleRate / sampleRate))
        const numberOfFrames = Math.floor(data.numberOfFrames / step)
        const pcm = new Int16Array(numberOfFrames)
        const scale = 1.0 / (step * data.numberOfChannels)
        for (let frame = 0; frame < numberOfFrames; frame++) {
            let sum = 0.0
            for (const channel of data.frames) {
                for (let offset = 0; offset < step; offset++) {sum += channel[frame * step + offset]}
            }
            pcm[frame] = Math.max(-32768, Math.min(32767, Math.round(sum * scale * 32767)))
        }
        return {sampleRate: data.sampleRate / step, numberOfFrames, pcm16: toBase64(new Uint8Array(pcm.buffer))}
    }

    const addDrums = async (service: StudioService, plan: DrumPlan): Promise<string> => {
        if (!service.hasProfile) {return panic("No project is open")}
        const {project, sampleService} = service
        const attachment: Array<InstrumentFactories.PlayfieldAttachment[number]> = []
        for (const {note, name, exclude, wav} of plan.samples) {
            const sample = await sampleService.importFile({name, arrayBuffer: fromBase64(wav)})
            attachment.push({note, name, exclude, uuid: UUID.parse(sample.uuid), durationInSeconds: sample.duration})
        }
        const {editing, api} = project
        return editing.modify(() => {
            const {audioUnitBox, trackBox} = api.createInstrument(InstrumentFactories.Playfield,
                {name: plan.label, attachment})
            applySound(service, audioUnitBox, null, plan.sound)
            plan.regions.forEach(({position, duration, loopDuration, label, notes}) => {
                const region = api.createNoteRegion({trackBox, position, duration, loopDuration, name: label})
                notes.forEach(note => api.createNoteEvent({owner: region, ...note}))
            })
            return UUID.toString(audioUnitBox.address.uuid)
        }).unwrap("Could not add drums")
    }

    const addAudio = async (service: StudioService, name: string, wav: string, position: ppqn): Promise<string> => {
        if (!service.hasProfile) {return panic("No project is open")}
        const {project, sampleService} = service
        const sample = await sampleService.importFile({name, arrayBuffer: fromBase64(wav)})
        const {editing, boxGraph, api} = project
        return editing.modify(() => {
            const {trackBox, instrumentBox} = api.createInstrument(InstrumentFactories.Tape)
            instrumentBox.label.setValue(name)
            const uuid = UUID.parse(sample.uuid)
            const audioFileBox = boxGraph.findBox<AudioFileBox>(uuid)
                .unwrapOrElse(() => AudioFileBox.create(boxGraph, uuid, box => {
                    box.fileName.setValue(name)
                    box.startInSeconds.setValue(0)
                    box.endInSeconds.setValue(sample.duration)
                }))
            const region = AudioContentFactory.createNotStretchedRegion({
                boxGraph, sample, audioFileBox, position, targetTrack: trackBox
            })
            return UUID.toString(region.address.uuid)
        }).unwrap("Could not add audio")
    }

    const addNotes = (service: StudioService, plan: NotePlan): string => {
        if (!service.hasProfile) {return panic("No project is open")}
        const {editing, api, boxGraph} = service.project
        return editing.modify(() => {
            const soundfont = plan.sound?.soundfont
            const {audioUnitBox, trackBox, instrumentBox} = isDefined(soundfont)
                ? api.createInstrument(InstrumentFactories.Soundfont, {
                    name: plan.label,
                    attachment: boxGraph.findBox<SoundfontFileBox>(UUID.parse(soundfont.uuid))
                        .unwrapOrElse(() => SoundfontFileBox.create(boxGraph, UUID.parse(soundfont.uuid),
                            box => box.fileName.setValue(soundfont.name)))
                })
                : api.createInstrument(InstrumentFactories.Vaporisateur, {name: plan.label})
            if (isDefined(soundfont)) {setValues(instrumentBox, {presetIndex: soundfont.preset})}
            applySound(service, audioUnitBox, instrumentBox, plan.sound)
            plan.regions.forEach(({position, duration, loopDuration, label, notes}) => {
                const region = api.createNoteRegion({trackBox, position, duration, loopDuration, name: label})
                notes.forEach(note => api.createNoteEvent({owner: region, ...note}))
            })
            return UUID.toString(audioUnitBox.address.uuid)
        }).unwrap("Could not add notes")
    }

    const setSound = (service: StudioService, unitUuid: string, sound: SoundPlan): void => {
        if (!service.hasProfile) {return panic("No project is open")}
        const {editing, api, boxGraph} = service.project
        const audioUnitBox = boxGraph.findBox<AudioUnitBox>(UUID.parse(unitUuid)).unwrap("Track not found")
        const current = audioUnitBox.input.pointerHub.incoming().at(0)?.box
        if (!isDefined(current) || !DeviceBoxUtils.isInstrumentDeviceBox(current)) {return panic("Track has no instrument")}
        const label = DeviceBoxUtils.lookupLabelField(current).getValue()
        editing.modify(() => {
            const {soundfont} = sound
            const replaced = isDefined(soundfont)
                ? api.replaceMIDIInstrument(current as InstrumentBox, InstrumentFactories.Soundfont,
                    boxGraph.findBox<SoundfontFileBox>(UUID.parse(soundfont.uuid))
                        .unwrapOrElse(() => SoundfontFileBox.create(boxGraph, UUID.parse(soundfont.uuid),
                            box => box.fileName.setValue(soundfont.name))))
                : api.replaceMIDIInstrument(current as InstrumentBox, InstrumentFactories.Vaporisateur)
            const instrumentBox = replaced.asOption().unwrap("Could not replace the instrument")
            instrumentBox.label.setValue(label)
            if (isDefined(soundfont)) {setValues(instrumentBox, {presetIndex: soundfont.preset})}
            audioUnitBox.audioEffects.pointerHub.incoming().forEach(({box}) => box.delete())
            applySound(service, audioUnitBox, instrumentBox, sound)
        })
    }

    // Sets fields of a box by name. A path walks into nested objects and arrays: "oscillators.1.volume"
    const setValues = (box: Box, values: DeviceValues): void => {
        Object.entries(values).forEach(([path, value]) => {
            const field = path.split(".").reduce((current: any, segment: string) => {
                const next = /^\d+$/.test(segment) ? current.getField(Number(segment)) : current[segment]
                return isDefined(next) ? next : panic(`${box.name} has no field '${path}'`)
            }, box)
            if (typeof field.setValue !== "function") {return panic(`'${path}' of ${box.name} is not a value`)}
            field.setValue(value)
        })
    }

    const applySound = (service: StudioService, audioUnitBox: AudioUnitBox, instrumentBox: Nullable<Box>,
                        sound?: SoundPlan): void => {
        if (!isDefined(sound)) {return}
        if (isDefined(sound.values) && instrumentBox !== null) {setValues(instrumentBox, sound.values)}
        if (isDefined(sound.volume)) {audioUnitBox.volume.setValue(sound.volume)}
        sound.effects?.forEach(({type, label, values}) => {
            const effectBox = service.project.api.insertEffect(audioUnitBox.audioEffects, EffectFactories.AudioNamed[type])
            if (isDefined(label)) {effectBox.label.setValue(label)}
            if (isDefined(values)) {setValues(effectBox, values)}
        })
    }

    const removeTrack = (service: StudioService, unitUuid: string): void => {
        if (!service.hasProfile) {return panic("No project is open")}
        const {editing, api, boxGraph} = service.project
        const audioUnitBox = boxGraph.findBox<AudioUnitBox>(UUID.parse(unitUuid)).unwrap("Track not found")
        editing.modify(() => api.deleteAudioUnit(audioUnitBox))
    }

    const setMarkers = (service: StudioService, markers: ReadonlyArray<{ position: ppqn, label: string }>): void => {
        if (!service.hasProfile) {return panic("No project is open")}
        const {editing, boxGraph, timelineBox} = service.project
        editing.modify(() => {
            timelineBox.markerTrack.markers.pointerHub.incoming().forEach(({box}) => box.delete())
            markers.forEach(({position, label}) => MarkerBox.create(boxGraph, UUID.generate(), box => {
                box.position.setValue(position)
                box.label.setValue(label)
                box.hue.setValue(190)
                box.track.refer(timelineBox.markerTrack.markers)
            }))
        })
    }

    const setHue = (service: StudioService, unitUuid: string, hue: number): int => {
        if (!service.hasProfile) {return panic("No project is open")}
        const {editing, boxGraph} = service.project
        const audioUnitBox = boxGraph.findBox<AudioUnitBox>(UUID.parse(unitUuid)).unwrap("Track not found")
        const regions = audioUnitBox.tracks.pointerHub.incoming().flatMap(({box}) => asInstanceOf(box, TrackBox)
            .regions.pointerHub.incoming().map(({box: region}) => region))
            .filter(box => isInstanceOf(box, AudioRegionBox) || isInstanceOf(box, NoteRegionBox))
        editing.modify(() => regions.forEach(region => region.hue.setValue(hue)))
        return regions.length
    }

    const humanize = (service: StudioService, regionUuid: string,
                      strength: { milliseconds: number, velocity: number }, seed: int): int => {
        if (!service.hasProfile) {return panic("No project is open")}
        const {editing, boxGraph, timelineBox} = service.project
        const region = boxGraph.findBox<NoteRegionBox>(UUID.parse(regionUuid)).unwrap("Region not found")
        const events = region.events.targetVertex.mapOr(({box}) => asInstanceOf(box, NoteEventCollectionBox)
            .events.pointerHub.incoming().map(({box: event}) => asInstanceOf(event, NoteEventBox)), [])
        editing.modify(() => Humanize.modify(events, Humanize.options(strength, timelineBox.bpm.getValue(), seed)))
        return events.length
    }

    const notes = (service: StudioService, regionUuid: string): ReadonlyArray<NoteInfo> => {
        if (!service.hasProfile) {return panic("No project is open")}
        const region = service.project.boxGraph.findBox<NoteRegionBox>(UUID.parse(regionUuid)).unwrap("Region not found")
        return region.events.targetVertex.mapOr(({box}) => asInstanceOf(box, NoteEventCollectionBox).events.pointerHub.incoming()
            .map(({box: event}) => asInstanceOf(event, NoteEventBox))
            .map(event => ({
                position: event.position.getValue(), duration: event.duration.getValue(),
                pitch: event.pitch.getValue(), velocity: event.velocity.getValue()
            }))
            .sort((noteA, noteB) => noteA.position - noteB.position || noteA.pitch - noteB.pitch), [])
    }

    const setTempo = (service: StudioService, plan: TempoPlan): void => {
        if (!service.hasProfile) {return panic("No project is open")}
        const {editing, boxGraph, timelineBox} = service.project
        editing.modify(() => {
            timelineBox.bpm.setValue(plan.bpm)
            const {tempoTrack} = timelineBox
            const collection = tempoTrack.events.targetVertex
                .mapOr(({box}) => asInstanceOf(box, ValueEventCollectionBox), null)
                ?? ValueEventCollectionBox.create(boxGraph, UUID.generate(), box => tempoTrack.events.refer(box.owners))
            collection.events.pointerHub.incoming().forEach(({box}) => box.delete())
            plan.events.forEach(event => {
                const eventBox = ValueEventBox.create(boxGraph, UUID.generate(), box => {
                    box.position.setValue(event.position)
                    box.index.setValue(0)
                    box.value.setValue(event.bpm)
                    box.events.refer(collection.events)
                })
                InterpolationFieldAdapter.write(eventBox.interpolation, Interpolation.None)
            })
            tempoTrack.enabled.setValue(plan.events.length > 0)
            plan.regions.forEach(({uuid, position}) => boxGraph.findBox<AudioRegionBox>(UUID.parse(uuid))
                .ifSome(box => box.position.setValue(position)))
        })
    }

    const toBase64 = (bytes: Uint8Array): string => {
        const chunks: Array<string> = []
        for (let offset = 0; offset < bytes.length; offset += 0x8000) {
            chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 0x8000)))
        }
        return btoa(chunks.join(""))
    }

    const fromBase64 = (text: string): ArrayBuffer =>
        Uint8Array.from(atob(text), char => char.charCodeAt(0)).buffer
}

declare global {
    interface Window {
        openDAWAgent?: AgentBridge.Api
    }
}
