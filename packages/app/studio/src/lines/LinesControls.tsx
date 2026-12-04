import css from "./LinesControls.sass?inline"
import {Html} from "@opendaw/lib-dom"
import {Lifecycle} from "@opendaw/lib-std"
import {createElement} from "@opendaw/lib-jsx"
import {Promises} from "@opendaw/lib-runtime"
import {StudioService} from "@/service/StudioService"
import {Lines} from "@/lines/Lines"
import {COLS} from "@/lines/engine/presets.js"
import {Dialogs} from "@/ui/components/dialogs"

const className = Html.adoptStyleSheet(css, "LinesControls")

type Construct = {
    lifecycle: Lifecycle
    service: StudioService
}

const ModeNames: Record<string, string> = {
    lines: "Linien", dots: "Siebdruck-Punkte", glitch: "Glitch", ascii: "ASCII", paint: "Malerei", dubuffet: "Dubuffet"
}

export const LinesControls = ({lifecycle, service}: Construct) => {
    const updates: Array<() => void> = []
    const select = (options: ReadonlyArray<[string, string]>, read: () => string, write: (value: string) => void): HTMLSelectElement => {
        const element: HTMLSelectElement = (
            <select onchange={() => write(element.value)}>
                {options.map(([value, text]) => <option value={value}>{text}</option>)}
            </select>
        )
        updates.push(() => {element.value = read()})
        return element
    }
    const fileInput: HTMLInputElement = (
        <input type="file" accept="image/*,video/*" className="hidden" onchange={() => {
            const file = fileInput.files?.item(0)
            fileInput.value = ""
            if (file === null || file === undefined) {return}
            Promises.tryCatch(Lines.setFile(file)).then(result => {
                if (result.status === "rejected") {Dialogs.info({headline: "Lines", message: String(result.error)}).finally()}
            })
        }}/>
    )
    const sourceName: HTMLElement = <span/>
    const trackButton: HTMLButtonElement = <button onclick={() => Lines.addTrack(service)}>Lines-Spur anlegen</button>
    updates.push(() => {
        sourceName.textContent = Lines.getStatus().source
        trackButton.disabled = Lines.hasTrack(service)
        trackButton.textContent = Lines.hasTrack(service) ? "Lines-Spur ist angelegt" : "Lines-Spur anlegen"
    })
    const groups = Lines.Groups.map(({title, params}) => {
        const heading: HTMLElement = <h2>{title}</h2>
        const rows: HTMLElement = <div className="params"/>
        const visible: Array<(mode: string) => boolean> = []
        params.forEach(([key, label, min, max, step, , only]) => {
            const output: HTMLOutputElement = <output/>
            const range: HTMLInputElement = (
                <input type="range" min={String(min)} max={String(max)} step={String(step)} data-param={key}
                       oninput={() => Lines.setParam(key, Number(range.value))}/>
            )
            const midi: HTMLButtonElement = (
                <button className="midi" title="Mit einem Regler am MIDI-Controller verbinden" onclick={() => {
                    if (Lines.isLearning(key)) {Lines.learn(null)} else if (Lines.mapping(key) !== null) {Lines.forget(key)} else {Lines.learn(key)}
                }}/>
            )
            const name: HTMLElement = <label title={label}>{label}</label>
            rows.append(name, output, midi, range)
            visible.push(mode => only === undefined || only === mode)
            updates.push(() => {
                const {mode, params: values} = Lines.current()
                const shown = only === undefined || only === mode
                ;[name, output, midi, range].forEach(element => element.classList.toggle("hidden", !shown))
                range.value = String(values[key])
                output.textContent = String(Math.round(values[key] * 1000) / 1000)
                const mapped = Lines.mapping(key)
                midi.classList.toggle("learning", Lines.isLearning(key))
                midi.classList.toggle("mapped", mapped !== null)
                midi.textContent = Lines.isLearning(key) ? "Regler drehen" : mapped !== null ? `CC ${mapped.controller}` : "MIDI"
            })
        })
        updates.push(() => {
            const shown = visible.some(test => test(Lines.current().mode))
            heading.classList.toggle("hidden", !shown)
            rows.classList.toggle("hidden", !shown)
        })
        return [heading, rows]
    })
    const colours = COLS.map(([key, label]) => {
        const input: HTMLInputElement = <input type="color" title={label} oninput={() => Lines.setColour(key, input.value)}/>
        updates.push(() => {input.value = Lines.current().colours[key] ?? "#000000"})
        return input
    })
    const refresh = () => updates.forEach(update => update())
    lifecycle.ownAll(Lines.subscribe(refresh), service.projectProfileService.catchupAndSubscribe(refresh))
    const element: HTMLElement = (
        <div className={className} data-lines-controls="">
            <p className="note">Das Bild folgt dem Ton des Projekts. Der Look wird mit dem Projekt gespeichert. Auf einer
                Spur namens „Lines“ schaltet jede Region beim Abspielen auf den Look, der in ihrem Namen steht
                (z. B. „glitch“, „scientist“ oder „Neon period=14“).</p>
            <div className="row">
                <span>Look</span>
                {select(Lines.Modes.map(mode => [mode, ModeNames[mode] ?? mode]), () => Lines.current().mode, Lines.setMode)}
            </div>
            <div className="row">
                <span>Farben</span>
                {select([...Lines.Presets.map((preset): [string, string] => [preset, preset]), ["Custom", "Eigene"]],
                    () => Lines.current().preset, Lines.setPreset)}
            </div>
            <div className="colours">{colours}</div>
            <div className="row">
                <span>Song-Look</span>
                {select([["", "auswählen..."], ...Lines.LookNames.map((look): [string, string] => [look, look])], () => "", Lines.applyLook)}
            </div>
            <div className="row">
                <span>Bild</span>
                <button onclick={() => fileInput.click()}>Video oder Bild...</button>
                <button onclick={() => Promises.tryCatch(Lines.useWebcam()).then(result => {
                    if (result.status === "rejected") {Dialogs.info({headline: "Lines", message: "Die Kamera ist nicht verfügbar."}).finally()}
                })}>Kamera</button>
                <button onclick={() => Lines.clearSource()}>Testbild</button>
                {fileInput}
            </div>
            <p className="note">Bild: {sourceName}</p>
            <div className="row">
                {trackButton}
                <button onclick={() => Lines.reset()}>Zurücksetzen</button>
            </div>
            {groups}
        </div>
    )
    refresh()
    return element
}
