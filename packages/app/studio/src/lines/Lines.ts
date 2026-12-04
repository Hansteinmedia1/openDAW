import {isDefined, JSONValue, Notifier, Nullable, Observer, Subscription, Terminable, Terminator, tryCatch} from "@opendaw/lib-std"
import {AnimationFrame} from "@opendaw/lib-dom"
import {MidiData} from "@opendaw/lib-midi"
import {AudioUnitBox, NoteRegionBox, TrackBox} from "@opendaw/studio-boxes"
import {DeviceBoxUtils, EngineAddresses, InstrumentFactories, MetaData} from "@opendaw/studio-adapters"
import {MidiDevices, Project} from "@opendaw/studio-core"
import {StudioService} from "@/service/StudioService"
import {AudioLevels, createEngine} from "./engine/engine.js"
import {C, P, state} from "./engine/state.js"
import {size} from "./engine/source.js"
import {createFeatures, createLeveler, energies, normalise} from "./engine/features.js"
import {ASCII, COLOUR_PARAMS, DUBUFFET, GLITCH, IMAGE, LINES, MODES, PAINT, ParamDefinition, REACT} from "./engine/params.js"
import {DEFAULT_PRESET, PRESETS} from "./engine/presets.js"
import {LOOKS} from "./engine/looks.js"

// Lines inside the studio: the picture engine of Apps/Lines, driven by the project's sound instead of a microphone.
// The look is stored with the project. Regions on a track named "Lines" switch the look while the song plays.
export namespace Lines {
    export type Look = { mode?: string, preset?: string, params?: Record<string, number>, colours?: Record<string, string> }
    export type Settings = Required<Look>
    export type Mapping = { channel: number, controller: number }
    export type Status = {
        running: boolean, frames: number, beats: number, levels: AudioLevels, mode: string, region: Nullable<string>
        source: string, size: [number, number], error: Nullable<string>
    }

    export const Origin = "basalt-lines"
    export const TrackLabel = "Lines"
    export const Groups: ReadonlyArray<{ title: string, params: ReadonlyArray<ParamDefinition> }> = [
        {title: "Linien", params: LINES}, {title: "Glitch", params: GLITCH}, {title: "ASCII", params: ASCII},
        {title: "Malerei", params: PAINT}, {title: "Dubuffet", params: DUBUFFET}, {title: "Bild", params: IMAGE},
        {title: "Reaktion auf Musik", params: REACT}, {title: "Farbe", params: COLOUR_PARAMS}
    ]
    export const Modes = MODES
    export const Presets: ReadonlyArray<string> = Object.keys(PRESETS)
    export const LookNames: ReadonlyArray<string> = Object.keys(LOOKS)

    const definitions = new Map(Groups.flatMap(({params}) => params).map(definition => [definition[0], definition]))
    const defaults: Settings = {
        mode: "lines", preset: DEFAULT_PRESET, colours: {...PRESETS[DEFAULT_PRESET]},
        params: Object.fromEntries(Array.from(definitions.values(), ([key, , , , , initial]) => [key, initial]))
    }
    const changed = new Notifier<void>()
    const MappingStore = "basalt-lines-midi"
    let base: Settings = structuredClone(defaults)
    let regionLook: Nullable<string> = null
    let mappings: Record<string, Mapping> = tryCatch(() => JSON.parse(localStorage.getItem(MappingStore) ?? "{}")).value ?? {}
    let learning: Nullable<string> = null
    let image: Nullable<HTMLImageElement | HTMLVideoElement> = null
    let imageDirty = false
    let sourceName = "Testbild"
    let stream: Nullable<MediaStream> = null
    const status: Status = {
        running: false, frames: 0, beats: 0, levels: {bass: 0, mid: 0, high: 0, rms: 0}, mode: "lines", region: null,
        source: sourceName, size: [0, 0], error: null
    }

    const apply = ({mode, preset, params, colours}: Settings): void => {
        state.mode = mode
        state.preset = preset
        Object.keys(P).forEach(key => {if (!(key in params)) {delete P[key]}})
        Object.assign(P, params)
        Object.assign(C, colours)
        status.mode = mode
    }
    const merge = (settings: Settings, look: Look): Settings => ({
        mode: isDefined(look.mode) && MODES.includes(look.mode) ? look.mode : settings.mode,
        preset: look.preset ?? settings.preset,
        params: {...settings.params, ...look.params},
        colours: {...settings.colours, ...(isDefined(look.preset) ? PRESETS[look.preset] : {}), ...look.colours}
    })
    const refresh = (): void => {
        const look = isDefined(regionLook) ? parseLook(regionLook) : null
        apply(isDefined(look) ? merge(base, look) : base)
    }
    apply(base)

    // A region label: the name of a look, a mode or a colour preset, then optional "key=value" pairs
    export const parseLook = (label: string): Nullable<Look> => {
        const pairs: Record<string, number> = {}
        const words = label.trim().split(/\s+/).filter(word => {
            const match = /^([A-Za-z]+)=(-?\d+(?:\.\d+)?)$/.exec(word)
            if (!isDefined(match) || !definitions.has(match[1])) {return true}
            pairs[match[1]] = Number(match[2])
            return false
        })
        const name = words.join(" ").toLowerCase()
        const look = Object.entries(LOOKS).find(([key]) => key.toLowerCase() === name)?.[1]
        const mode = MODES.find(entry => entry === name)
        const preset = Presets.find(entry => entry.toLowerCase() === name)
        if (!isDefined(look) && !isDefined(mode) && !isDefined(preset) && Object.keys(pairs).length === 0) {return null}
        return {mode: look?.mode ?? mode, preset, params: {...look?.params, ...pairs}, colours: look?.colours}
    }

    export const settings = (): Settings => structuredClone(base)
    export const current = (): Settings => ({mode: state.mode, preset: state.preset, params: {...P}, colours: {...C}})
    export const subscribe = (observer: Observer<void>): Subscription => changed.subscribe(observer)
    export const getStatus = (): Status => ({...status, levels: {...status.levels}})
    const update = (next: Settings): void => {
        base = next
        refresh()
        changed.notify()
    }
    export const setParam = (key: string, value: number): void => {
        const definition = definitions.get(key)
        if (!isDefined(definition) || !Number.isFinite(value)) {return}
        update({...base, params: {...base.params, [key]: Math.min(definition[3], Math.max(definition[2], value))}})
    }
    export const setMode = (mode: string): void => {if (MODES.includes(mode)) {update({...base, mode})}}
    export const setPreset = (preset: string): void => {
        if (preset in PRESETS) {update({...base, preset, colours: {...PRESETS[preset]}})}
    }
    export const setColour = (key: string, value: string): void => update({...base, preset: "Custom", colours: {...base.colours, [key]: value}})
    export const applyLook = (name: string): void => {
        const look = LOOKS[name]
        if (isDefined(look)) {update(merge({...defaults, params: {...defaults.params}}, look))}
    }
    export const reset = (): void => update(structuredClone(defaults))

    // --- Picture ---

    const placeholder = (): HTMLCanvasElement => {
        const canvas = document.createElement("canvas")
        canvas.width = 960
        canvas.height = 540
        const context = canvas.getContext("2d")
        if (!isDefined(context)) {return canvas}
        context.fillStyle = "#2a2a2a"
        context.fillRect(0, 0, 960, 540)
        const blobs: ReadonlyArray<[number, number, number, number]> = [[600, 260, 260, 1], [250, 380, 200, 0.7], [800, 100, 150, 0.5]]
        blobs.forEach(([x, y, radius, alpha]) => {
            const gradient = context.createRadialGradient(x, y, 0, x, y, radius)
            gradient.addColorStop(0, `rgba(255,255,255,${alpha})`)
            gradient.addColorStop(1, "rgba(255,255,255,0)")
            context.fillStyle = gradient
            context.fillRect(0, 0, 960, 540)
        })
        context.strokeStyle = "#000"
        context.lineWidth = 28
        context.beginPath()
        context.arc(600, 260, 130, 0, Math.PI * 2)
        context.stroke()
        return canvas
    }
    const releaseSource = (): void => {
        stream?.getTracks().forEach(track => track.stop())
        stream = null
        if (image instanceof HTMLVideoElement) {
            image.pause()
            URL.revokeObjectURL(image.src)
        }
        image = null
    }
    const setSource = (element: Nullable<HTMLImageElement | HTMLVideoElement>, name: string): void => {
        image = element
        imageDirty = true
        sourceName = name
        status.source = name
        changed.notify()
    }
    export const setFile = (file: File): Promise<void> => new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file)
        if (file.type.startsWith("image/")) {
            const element = new Image()
            element.onload = () => {
                releaseSource()
                setSource(element, file.name)
                resolve()
            }
            element.onerror = () => reject(new Error("Das Bild lässt sich nicht lesen"))
            element.src = url
            return
        }
        const video = document.createElement("video")
        Object.assign(video, {loop: true, muted: true, playsInline: true})
        video.onloadeddata = () => {
            releaseSource()
            setSource(video, file.name)
            video.play().finally(() => resolve())
        }
        video.onerror = () => reject(new Error("Das Video lässt sich nicht lesen"))
        video.src = url
    })
    export const useWebcam = async (): Promise<void> => {
        const next = await navigator.mediaDevices.getUserMedia({video: {width: 1920, height: 1080}})
        const video = document.createElement("video")
        Object.assign(video, {muted: true, playsInline: true, srcObject: next})
        await video.play()
        releaseSource()
        stream = next
        setSource(video, "Kamera")
    }
    export const clearSource = (): void => {
        releaseSource()
        setSource(null, "Testbild")
    }

    // --- MIDI: a controller moves a slider. Learned per browser, not per project ---

    export const mapping = (key: string): Nullable<Mapping> => mappings[key] ?? null
    export const isLearning = (key: string): boolean => learning === key
    export const learn = (key: Nullable<string>): void => {
        learning = key
        changed.notify()
    }
    export const forget = (key: string): void => {
        delete mappings[key]
        localStorage.setItem(MappingStore, JSON.stringify(mappings))
        changed.notify()
    }
    export const controller = (channel: number, number: number, value: number): void => {
        if (isDefined(learning)) {
            mappings = Object.fromEntries(Object.entries(mappings)
                .filter(([, other]) => other.channel !== channel || other.controller !== number))
            mappings[learning] = {channel, controller: number}
            localStorage.setItem(MappingStore, JSON.stringify(mappings))
            learning = null
        }
        Object.entries(mappings).forEach(([key, target]) => {
            const definition = definitions.get(key)
            if (target.channel !== channel || target.controller !== number || !isDefined(definition)) {return}
            const [, , min, max, step] = definition
            setParam(key, Math.round((min + value * (max - min)) / step) * step)
        })
    }
    const listenMidi = (): Terminable => MidiDevices.subscribeMessageEvents(event => {
        const data = event.data
        if (!isDefined(data) || data.length < 3) {return}
        MidiData.accept(data, {controller: (number, value) => controller(data[0] & 0x0F, number, value)})
    })

    // --- Project: the look lives in the project file, a "Lines" track switches it by region ---

    const isSettings = (value: Nullable<JSONValue>): value is Settings & JSONValue =>
        isDefined(value) && typeof value === "object" && !Array.isArray(value)
        && typeof value.mode === "string" && typeof value.params === "object" && typeof value.colours === "object"
    const linesTracks = (project: Project): ReadonlyArray<TrackBox> => project.rootBox.audioUnits.pointerHub.incoming()
        .map(({box}) => box)
        .filter((box): box is AudioUnitBox => box instanceof AudioUnitBox)
        .filter(unit => DeviceBoxUtils.lookupLabelField(unit.input.pointerHub.incoming().at(0)?.box).getValue()
            .trim().toLowerCase().startsWith(TrackLabel.toLowerCase()))
        .flatMap(unit => unit.tracks.pointerHub.incoming().map(({box}) => box))
        .filter((box): box is TrackBox => box instanceof TrackBox)
    const regionAt = (project: Project, position: number): Nullable<string> => {
        for (const track of linesTracks(project)) {
            for (const {box} of track.regions.pointerHub.incoming()) {
                if (!(box instanceof NoteRegionBox) || box.mute.getValue()) {continue}
                const start = box.position.getValue()
                if (position >= start && position < start + box.duration.getValue()) {return box.label.getValue()}
            }
        }
        return null
    }
    export const hasTrack = (service: StudioService): boolean => service.hasProfile && linesTracks(service.project).length > 0
    // The track carries no sound: its regions are the cue list (label = look), drawn like any other region
    export const addTrack = (service: StudioService): void => {
        if (!service.hasProfile || hasTrack(service)) {return}
        const {editing, api, timelineBoxAdapter} = service.project
        editing.modify(() => {
            const {audioUnitBox, trackBox} = api.createInstrument(InstrumentFactories.Vaporisateur, {name: TrackLabel})
            audioUnitBox.mute.setValue(true)
            api.createNoteRegion({trackBox, position: 0, duration: timelineBoxAdapter.signatureDuration * 4, name: state.mode})
        })
    }
    const attach = (project: Project): Terminable => {
        const lifecycle = new Terminator()
        let writing = false
        let timer: ReturnType<typeof setTimeout> | undefined
        lifecycle.own(MetaData.catchupAndSubscribe(project.rootBox, Origin, option => {
            if (writing) {return}
            const value = option.unwrapOrNull()
            base = isSettings(value) ? merge(structuredClone(defaults), value) : structuredClone(defaults)
            refresh()
            changed.notify()
        }))
        lifecycle.own(changed.subscribe(() => {
            clearTimeout(timer)
            timer = setTimeout(() => {
                const stored = MetaData.read(project.rootBox, Origin)
                if (JSON.stringify(stored) === JSON.stringify(base)) {return}
                writing = true
                project.editing.modify(() => MetaData.store(project.rootBox, base, Origin), false)
                writing = false
            }, 400)
        }))
        lifecycle.own({terminate: () => clearTimeout(timer)})
        return lifecycle
    }

    // --- Drawing ---

    export const mount = (canvas: HTMLCanvasElement, service: StudioService): Terminable => {
        const lifecycle = new Terminator()
        const created = tryCatch(() => createEngine(canvas))
        if (created.status === "failure") {
            status.error = String(created.error)
            return lifecycle
        }
        const engine = created.value
        const features = createFeatures()
        const leveler = createLeveler()
        const still = placeholder()
        const silence = new Float32Array(2)
        let spectrum: Float32Array = silence
        let waveform: Float32Array = silence
        let sampleRate = 48000
        let last = performance.now()
        let lookCheck = 0
        let uploaded: Nullable<CanvasImageSource> = null
        const projectLifecycle = lifecycle.own(new Terminator())
        lifecycle.own(service.projectProfileService.catchupAndSubscribe(optProfile => {
            projectLifecycle.terminate()
            optProfile.ifSome(({project}) => {
                sampleRate = project.engine.sampleRate
                projectLifecycle.ownAll(attach(project),
                    project.liveStreamReceiver.subscribeFloats(EngineAddresses.SPECTRUM, values => {spectrum = values}),
                    project.liveStreamReceiver.subscribeFloats(EngineAddresses.WAVEFORM, values => {waveform = values}))
            })
        }))
        lifecycle.own(listenMidi())
        const upload = (): void => {
            const source = image ?? still
            if (source instanceof HTMLVideoElement) {
                if (source.readyState < 2 || source.videoWidth === 0) {return}
                size.w = source.videoWidth
                size.h = source.videoHeight
            } else {
                if (uploaded === source && !imageDirty) {return}
                size.w = source instanceof HTMLImageElement ? source.naturalWidth : source.width
                size.h = source instanceof HTMLImageElement ? source.naturalHeight : source.height
            }
            imageDirty = false
            uploaded = source
            const {gl} = engine
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
            gl.generateMipmap(gl.TEXTURE_2D)
        }
        lifecycle.own(AnimationFrame.add(() => {
            const now = performance.now()
            const delta = Math.min(0.1, (now - last) / 1000)
            last = now
            const view = canvas.ownerDocument.defaultView
            const ratio = (P.renderScale ?? 1) * (view?.devicePixelRatio ?? 1)
            const width = Math.round(canvas.clientWidth * ratio), height = Math.round(canvas.clientHeight * ratio)
            if (width < 2 || height < 2) {return}
            if (canvas.width !== width || canvas.height !== height) {engine.resize(width, height)}
            if (service.hasProfile && now - lookCheck > 100) {
                lookCheck = now
                const {engine: {isPlaying, position}} = service.project
                const label = isPlaying.getValue() ? regionAt(service.project, position.getValue()) : null
                if (label !== regionLook) {
                    regionLook = label
                    status.region = label
                    refresh()
                }
            }
            const raw = energies(spectrum, waveform, sampleRate)
            if (features.update(normalise(raw, leveler.update(raw), P.audioGain ?? 1), now)) {
                engine.beat()
                status.beats++
            }
            upload()
            engine.render(now / 1000, delta, features.A, ratio)
            status.frames++
            status.levels = features.A
            status.size = [width, height]
        }))
        status.running = true
        status.error = null
        lifecycle.own({terminate: () => {status.running = false}})
        return lifecycle
    }
}
