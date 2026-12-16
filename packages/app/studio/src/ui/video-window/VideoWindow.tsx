import css from "./VideoWindow.sass?inline"
import {createElement} from "@opendaw/lib-jsx"
import {DefaultObservableValue, Lifecycle, Terminable, Terminator, UUID} from "@opendaw/lib-std"
import {AnimationFrame, Events, Html} from "@opendaw/lib-dom"
import {StudioService} from "@/service/StudioService"
import {VideoStore} from "@/ui/video-window/VideoStore"
import {ServerProjects} from "@/project/ServerProjects"

const className = Html.adoptStyleSheet(css, "VideoWindow")
const GeometryKey = "basalt-video-window"
// Seek only when the picture is further off than this; smaller drift is left alone to avoid stutter
const MaxDrift = 0.04

type Geometry = { left: number, top: number, width: number, height: number }
type Construct = { lifecycle: Lifecycle, service: StudioService }

export namespace VideoWindow {
    export const visible = new DefaultObservableValue<boolean>(false)
    export const toggle = (): void => visible.setValue(!visible.getValue())
    // Last state for tests and the agent bridge
    export const status = {file: "", videoTime: 0, transportTime: 0, playing: false, seeks: 0}
}

const readGeometry = (): Geometry => {
    try {
        const stored = JSON.parse(localStorage.getItem(GeometryKey) ?? "null")
        if (stored !== null && Number.isFinite(stored.left)) {return stored}
    } catch {/* fall back */}
    const width = 360, height = 640 + 26
    return {left: Math.max(0, window.innerWidth - width - 24), top: 64, width, height}
}

export const VideoWindowOverlay = ({lifecycle, service}: Construct) => {
    const video: HTMLVideoElement = <video muted playsInline preload="auto" className="hidden"/>
    const fileInput: HTMLInputElement = <input type="file" accept="video/*" className="hidden"/>
    const choose: HTMLButtonElement = <button onclick={() => fileInput.click()}>Video wählen</button>
    const name: HTMLElement = <span className="name">Video</span>
    const change: HTMLButtonElement = <button className="hidden" onclick={() => fileInput.click()}>Wechseln</button>
    const close: HTMLButtonElement = <button onclick={() => VideoWindow.visible.setValue(false)}>✕</button>
    const header: HTMLElement = <header>{name}{change}{close}</header>
    const element: HTMLElement = (
        <div className={className}>
            {header}
            <div className="stage">{video}{choose}{fileInput}</div>
        </div>
    )
    let geometry = readGeometry()
    // Keep the whole window on screen, shrink it if the screen is smaller
    const place = () => {
        geometry.width = Math.min(geometry.width, Math.max(160, window.innerWidth - 16))
        geometry.height = Math.min(geometry.height, Math.max(120, window.innerHeight - 16))
        geometry.left = Math.min(Math.max(0, geometry.left), Math.max(0, window.innerWidth - geometry.width))
        geometry.top = Math.min(Math.max(0, geometry.top), Math.max(0, window.innerHeight - geometry.height))
        Object.assign(element.style, {left: `${geometry.left}px`, top: `${geometry.top}px`,
            width: `${geometry.width}px`, height: `${geometry.height}px`})
    }
    const store = () => localStorage.setItem(GeometryKey, JSON.stringify(geometry))
    place()
    // Move by dragging the header (not its buttons)
    lifecycle.own(Events.subscribe(header, "pointerdown", (event: PointerEvent) => {
        if ((event.target as HTMLElement).closest("button") !== null) {return}
        event.preventDefault()
        const startX = event.clientX, startY = event.clientY, {left, top} = geometry
        header.setPointerCapture(event.pointerId)
        const move = Events.subscribe(header, "pointermove", (moved: PointerEvent) => {
            geometry = {...geometry, left: left + moved.clientX - startX, top: top + moved.clientY - startY}
            place()
        })
        const up = Events.subscribe(header, "pointerup", () => {move.terminate(); up.terminate(); store()})
    }))
    // Size from the native resize handle
    const resize = new ResizeObserver(() => {
        if (!element.classList.contains("visible")) {return}
        geometry = {...geometry, width: element.offsetWidth, height: element.offsetHeight}
        store()
    })
    resize.observe(element)
    lifecycle.own({terminate: () => resize.disconnect()})
    lifecycle.own(Events.subscribe(window, "resize", place))

    let currentKey: string | null = null
    let objectUrl: string | null = null
    const show = (file: { name: string, blob: Blob } | undefined) => {
        if (objectUrl !== null) {URL.revokeObjectURL(objectUrl); objectUrl = null}
        if (file === undefined) {
            video.removeAttribute("src")
            video.load()
            video.classList.add("hidden")
            change.classList.add("hidden")
            choose.classList.remove("hidden")
            name.textContent = "Video"
            VideoWindow.status.file = ""
            return
        }
        objectUrl = URL.createObjectURL(file.blob)
        video.src = objectUrl
        video.classList.remove("hidden")
        change.classList.remove("hidden")
        choose.classList.add("hidden")
        name.textContent = file.name
        VideoWindow.status.file = file.name
    }
    // A shared server project gets a new local profile each time it is opened, so it is keyed by its server id
    const projectKey = (): string | null => {
        const shared = ServerProjects.sharedProject().unwrapOrNull()
        if (shared !== null) {return `server:${shared.space}:${shared.uuid}`}
        return service.projectProfileService.getValue().map(profile => UUID.toString(profile.uuid)).unwrapOrNull()
    }
    const loadForProject = () => {
        const key = projectKey()
        if (key === currentKey) {return}
        currentKey = key
        if (key === null) {show(undefined); return}
        VideoStore.load(key).then(stored => {if (currentKey === key) {show(stored)}}, () => show(undefined))
    }
    lifecycle.own(Events.subscribe(fileInput, "change", () => {
        const file = fileInput.files?.item(0)
        fileInput.value = ""
        const key = projectKey()
        if (file === null || file === undefined || key === null) {return}
        const stored = {name: file.name, blob: file}
        show(stored)
        VideoStore.save(key, stored).catch(error => console.warn("Video not stored", error))
    }))

    // Follow the transport: picture time = engine time minus what the audio output still has to play
    const latency = (): number => {
        const context = service.audioContext
        const value = (Number.isFinite(context.outputLatency) ? context.outputLatency : 0)
            + (Number.isFinite(context.baseLatency) ? context.baseLatency : 0)
        return value
    }
    const follow = () => {
        if (!service.hasProfile || video.classList.contains("hidden") || video.readyState < 1) {return}
        const playing = service.engine.isPlaying.getValue()
        const seconds = service.project.tempoMap.ppqnToSeconds(service.engine.position.getValue())
        const target = Math.max(0, Math.min(video.duration || 0, playing ? seconds - latency() : seconds))
        const beyond = seconds >= (video.duration || 0)
        if (playing && !beyond) {
            if (video.paused) {video.currentTime = target; video.play().catch(() => {})}
            else if (Math.abs(video.currentTime - target) > MaxDrift) {video.currentTime = target; VideoWindow.status.seeks++}
        } else {
            if (!video.paused) {video.pause()}
            if (Math.abs(video.currentTime - target) > 0.001) {video.currentTime = target}
        }
        VideoWindow.status.videoTime = video.currentTime
        VideoWindow.status.transportTime = seconds
        VideoWindow.status.playing = !video.paused
    }
    let frame: Terminable = Terminable.Empty
    const running = lifecycle.own(new Terminator())
    lifecycle.own(VideoWindow.visible.catchupAndSubscribe(owner => {
        const on = owner.getValue()
        element.classList.toggle("visible", on)
        frame.terminate()
        if (on) {
            place()
            loadForProject()
            frame = running.own(AnimationFrame.add(() => {loadForProject(); follow()}))
        } else {
            video.pause()
        }
    }))
    lifecycle.own({terminate: () => frame.terminate()})
    return element
}
