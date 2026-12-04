import {isDefined, Nullable, RuntimeNotifier, Terminator} from "@opendaw/lib-std"
import {Promises} from "@opendaw/lib-runtime"
import {PPQN} from "@opendaw/lib-dsp"
import {StudioService} from "@/service/StudioService"
import {ServerProjects} from "@/project/ServerProjects"
import {LinkSync} from "@/link/LinkSync"
import {Dialogs} from "@/ui/components/dialogs"

// Reports the beat grid to the server so a paired watch can tap it: tempo, bar length and the server time of beat 0.
// With Ableton Link on, the grid is the session's; otherwise it follows this project's transport while it plays.
export namespace WatchPulse {
    export type Grid = { tempo: number, origin: number, quantum: number, running: boolean }
    export type Status = { active: boolean, published: Nullable<Grid>, clockOffset: number, clockUncertainty: number, publishes: number }

    const TickMillis = 250
    const KeepAliveMillis = 10_000
    const ClockMillis = 60_000
    const JumpMillis = 30
    const DriftMillis = 4
    const WindowTicks = 8
    const lifecycle = new Terminator()
    let active = false
    let clockOffset = 0
    let clockUncertainty = Number.POSITIVE_INFINITY
    let published: Nullable<Grid> = null
    let publishedAt = 0
    let publishes = 0
    let estimates: Array<number> = []
    let busy = false

    export const isActive = (): boolean => active
    export const status = (): Status => ({active, published, clockOffset, clockUncertainty, publishes})

    // Server time minus performance.now, from the request with the shortest round trip
    const measureClock = async (): Promise<void> => {
        const base = ServerProjects.serverUrl().unwrapOrNull()
        if (!isDefined(base)) {return}
        let best = Number.POSITIVE_INFINITY
        for (let attempt = 0; attempt < 5; attempt++) {
            const sent = performance.now()
            const result = await Promises.tryCatch(fetch(`${base}/api/pulse/time`, {credentials: "same-origin", cache: "no-store"})
                .then(response => response.json() as Promise<{ now: number }>))
            const received = performance.now()
            if (result.status === "rejected" || received - sent >= best) {continue}
            best = received - sent
            clockOffset = result.value.now - (sent + received) / 2
            clockUncertainty = best / 2
        }
    }

    // The engine reports its position a little late, never early: of the recent estimates the earliest is the closest
    const localGrid = (service: StudioService): Nullable<Grid> => {
        if (!service.hasProfile) {return null}
        const {engine, project: {timelineBoxAdapter}} = service
        const tempo = engine.bpm.getValue()
        const [nominator, denominator] = timelineBoxAdapter.signature
        const quantum = nominator * 4 / denominator
        if (!engine.isPlaying.getValue()) {
            estimates = []
            return {tempo, quantum, origin: published?.origin ?? clockOffset, running: false}
        }
        const heardLater = (service.audioContext.outputLatency ?? 0) * 1000
        const estimate = performance.now() + heardLater - engine.position.getValue() / PPQN.Quarter * 60000 / tempo + clockOffset
        const jumped = estimates.length > 0 && Math.abs(estimate - Math.min(...estimates)) > JumpMillis
        estimates = jumped || published?.tempo !== tempo ? [estimate] : [...estimates, estimate].slice(-WindowTicks)
        return {tempo, quantum, origin: Math.min(...estimates), running: true}
    }

    const currentGrid = (service: StudioService): Nullable<Grid> => {
        const link = LinkSync.grid()
        return isDefined(link) ? {tempo: link.tempo, quantum: link.quantum, origin: link.origin + clockOffset, running: true} : localGrid(service)
    }

    const tick = async (service: StudioService): Promise<void> => {
        if (busy || !ServerProjects.isSignedIn()) {return}
        const grid = currentGrid(service)
        if (!isDefined(grid)) {return}
        const now = performance.now()
        const changed = !isDefined(published) || published.tempo !== grid.tempo || published.quantum !== grid.quantum
            || published.running !== grid.running || (grid.running && Math.abs(published.origin - grid.origin) > DriftMillis)
        if (!changed && now - publishedAt < KeepAliveMillis) {return}
        busy = true
        const next = changed ? grid : published
        const result = await Promises.tryCatch(ServerProjects.request("pulse", "PUT", next))
        busy = false
        if (result.status === "rejected") {return}
        published = next
        publishedAt = now
        publishes++
    }

    export const start = async (service: StudioService): Promise<boolean> => {
        if (active) {return true}
        if (!await ServerProjects.ensureSession()) {return false}
        await measureClock()
        if (!Number.isFinite(clockUncertainty)) {
            RuntimeNotifier.notify({message: "Puls für die Uhr: der Server ist nicht erreichbar.", icon: "Warning"})
            return false
        }
        active = true
        published = null
        estimates = []
        const ticking = setInterval(() => {tick(service).finally()}, TickMillis)
        const syncing = setInterval(() => {measureClock().finally()}, ClockMillis)
        lifecycle.own({terminate: () => {clearInterval(ticking); clearInterval(syncing)}})
        return true
    }

    export const stop = (): void => {
        if (!active) {return}
        active = false
        lifecycle.terminate()
        if (isDefined(published) && ServerProjects.isSignedIn()) {
            Promises.tryCatch(ServerProjects.request("pulse", "PUT", {...published, running: false})).finally()
        }
        published = null
    }

    export const toggle = (service: StudioService): void => {
        if (active) {stop()} else {start(service).finally()}
    }

    // Shows the code the watch asks for; pairing also turns the pulse on
    export const pair = async (service: StudioService): Promise<void> => {
        if (!await start(service)) {return}
        const result = await Promises.tryCatch(ServerProjects.request<{ code: string, seconds: number }>("pulse/pair", "POST"))
        if (result.status === "rejected") {
            await Dialogs.info({headline: "Uhr koppeln", message: `Das hat nicht geklappt: ${String(result.error)}`})
            return
        }
        const {code, seconds} = result.value
        await Dialogs.info({
            headline: "Uhr koppeln",
            message: `Öffne „Basalt Puls“ auf der Uhr und tippe diesen Code ein:\n\n${code.slice(0, 3)} ${code.slice(3)}\n\nEr gilt ${Math.round(seconds / 60)} Minuten und nur einmal.`
        })
    }
}
