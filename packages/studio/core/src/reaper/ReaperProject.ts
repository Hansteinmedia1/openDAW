import {int, isDefined, Option, Optional, panic} from "@opendaw/lib-std"

export namespace ReaperProject {
    export type Node = { name: string, args: ReadonlyArray<string>, block: boolean, children: ReadonlyArray<Node> }
    export type Note = { time: number, duration: number, key: int, velocity: number }
    export type AudioSource = { type: "audio", file: string, sectionStart: number }
    export type NoteSource = { type: "notes", notes: ReadonlyArray<Note>, length: number, bpm: Optional<number> }
    export type Item = {
        name: string, position: number, length: number, mute: boolean, loop: boolean, gain: number
        fadeIn: number, fadeOut: number, offset: number, offsetInQuarters: Optional<number>, rate: number
        source: AudioSource | NoteSource
    }
    export type Track = { name: string, volume: number, pan: number, mute: boolean, items: ReadonlyArray<Item> }
    export type TempoPoint = { time: number, bpm: number, gradual: boolean }
    export type Marker = { time: number, name: string }
    export type Project = {
        version: string, bpm: number, numerator: int, denominator: int, masterVolume: number
        tempo: ReadonlyArray<TempoPoint>, markers: ReadonlyArray<Marker>, tracks: ReadonlyArray<Track>
        warnings: ReadonlyArray<string>
    }

    const AudioTypes: ReadonlyArray<string> = ["WAVE", "MP3", "FLAC", "VORBIS", "OPUS", "WAVPACK", "AIFF", "M4A"]
    const EffectTypes: ReadonlyArray<string> = ["VST", "AU", "JS", "CLAP", "LV2", "DX", "VIDEO_EFFECT"]

    export const tokenize = (line: string): ReadonlyArray<string> => {
        const tokens: Array<string> = []
        let index = 0
        while (index < line.length) {
            const char = line[index]
            if (char === " " || char === "\t") {
                index++
            } else if (char === "\"" || char === "'" || char === "`") {
                const end = line.indexOf(char, index + 1)
                tokens.push(line.slice(index + 1, end < 0 ? line.length : end))
                index = end < 0 ? line.length : end + 1
            } else {
                let end = index
                while (end < line.length && line[end] !== " " && line[end] !== "\t") {end++}
                tokens.push(line.slice(index, end))
                index = end
            }
        }
        return tokens
    }

    export const parseTree = (text: string): Node => {
        const root: Array<Node> = []
        const stack: Array<Array<Node>> = [root]
        for (const raw of text.split(/\r?\n/)) {
            const line = raw.trim()
            if (line.length === 0) {continue}
            if (line === ">") {
                if (stack.length > 1) {stack.pop()}
            } else if (line.startsWith("<")) {
                const [name = "", ...args] = tokenize(line.slice(1))
                const children: Array<Node> = []
                stack[stack.length - 1].push({name, args, block: true, children})
                stack.push(children)
            } else {
                const [name = "", ...args] = tokenize(line)
                stack[stack.length - 1].push({name, args, block: false, children: []})
            }
        }
        const project = root.at(0)
        return isDefined(project) && project.name === "REAPER_PROJECT" ? project : panic("Not a Reaper project")
    }

    export const parse = (text: string): Project => {
        const root = parseTree(text)
        const warnings: Array<string> = []
        const pool = new Map<string, NoteSource>()
        const tempoLine = line(root, "TEMPO")
        const folders: Array<{ volume: number, mute: boolean }> = []
        const tracks: Array<Track> = []
        for (const node of blocks(root, "TRACK")) {
            const [folderState, folderDelta] = [number(node, "ISBUS", 0, 0), number(node, "ISBUS", 1, 0)]
            const items = blocks(node, "ITEM").flatMap(item => readItem(item, pool, warnings).match<ReadonlyArray<Item>>({
                none: () => [], some: item => [item]
            }))
            const ownVolume = number(node, "VOLPAN", 0, 1.0)
            const ownMute = number(node, "MUTESOLO", 0, 0) !== 0
            const volume = folders.reduce((gain, folder) => gain * folder.volume, ownVolume)
            const mute = ownMute || folders.some(folder => folder.mute)
            if (effects(node).length > 0) {warnings.push("Track effects are not imported")}
            if (node.children.some(child => child.block && /ENV\d*$/.test(child.name))) {
                warnings.push("Track automation is not imported")
            }
            if (node.children.some(child => child.name === "AUXRECV")) {warnings.push("Sends are not imported")}
            const isFolder = folderState === 1
            if (!isFolder || items.length > 0) {
                tracks.push({name: line(node, "NAME")?.args.at(0) ?? "", volume, pan: number(node, "VOLPAN", 1, 0.0), mute, items})
            }
            if (isFolder) {
                folders.push({volume: ownVolume, mute: ownMute})
            } else if (folderState === 2) {
                folders.splice(Math.max(0, folders.length + Math.min(0, folderDelta)))
            }
        }
        const openRegions = new Set<string>()
        const markers: Array<Marker> = []
        for (const marker of root.children.filter(child => child.name === "MARKER")) {
            const [id = "", time = "0", name = "", flags = "0"] = marker.args
            if ((Number(flags) & 1) === 1) {
                if (openRegions.delete(id)) {continue}
                openRegions.add(id)
            }
            markers.push({time: Number(time), name})
        }
        const tempo = blocks(root, "TEMPOENVEX").flatMap(envelope => envelope.children)
            .filter(child => child.name === "PT")
            .map(point => ({time: Number(point.args[0]), bpm: Number(point.args[1]), gradual: Number(point.args[2] ?? 0) === 0}))
            .sort((pointA, pointB) => pointA.time - pointB.time)
        if (blocks(root, "TEMPOENVEX").flatMap(envelope => envelope.children)
            .some(child => child.name === "PT" && isDefined(child.args[3]) && Number(child.args[3]) !== 0)) {
            warnings.push("Time signature changes are not imported")
        }
        if (blocks(root, "MASTERFXLIST").some(chain => effects(chain, false).length > 0)) {
            warnings.push("Master effects are not imported")
        }
        return {
            version: root.args.at(1) ?? "",
            bpm: Number(tempoLine?.args[0] ?? 120.0),
            numerator: Number(tempoLine?.args[1] ?? 4),
            denominator: Number(tempoLine?.args[2] ?? 4),
            masterVolume: number(root, "MASTER_VOLUME", 0, 1.0),
            tempo, markers: markers.sort((markerA, markerB) => markerA.time - markerB.time), tracks, warnings
        }
    }

    const readItem = (item: Node, pool: Map<string, NoteSource>, warnings: Array<string>): Option<Item> => {
        const takes: Array<Array<Node>> = [[]]
        let active = 0
        for (const child of item.children) {
            if (child.name === "TAKE" && !child.block) {
                if (child.args.includes("SEL")) {active = takes.length}
                takes.push([])
            } else {
                takes[takes.length - 1].push(child)
            }
        }
        const take: Node = {name: "TAKE", args: [], block: true, children: takes[active]}
        const sourceNode = blocks(take, "SOURCE").at(0)
        if (!isDefined(sourceNode)) {
            warnings.push("Empty items are skipped")
            return Option.None
        }
        const read = readSource(sourceNode, pool, warnings)
        if (read.isEmpty()) {return Option.None}
        const source = read.unwrap()
        if (blocks(take, "TAKEFX").some(chain => effects(chain, false).length > 0)) {
            warnings.push("Take effects are not imported")
        }
        if (take.children.some(child => child.block && /ENV\d*$/.test(child.name))) {
            warnings.push("Take envelopes are not imported")
        }
        if (source.type === "audio" && (number(take, "PLAYRATE", 2, 0.0) !== 0.0
            || (number(take, "PLAYRATE", 0, 1.0) !== 1.0 && number(take, "PLAYRATE", 1, 1) !== 0))) {
            warnings.push("Pitch shift and preserved pitch are not imported, a changed rate changes the pitch")
        }
        const fade = (name: string): number => {
            const [length, auto] = [number(item, name, 1, 0.0), number(item, name, 2, 0.0)]
            return auto > 0.0 ? auto : Math.max(0.0, length)
        }
        const offsetLine = line(take, "SOFFS")
        return Option.wrap({
            name: line(take, "NAME")?.args.at(0) ?? "",
            position: number(item, "POSITION", 0, 0.0),
            length: number(item, "LENGTH", 0, 0.0),
            mute: number(item, "MUTE", 0, 0) !== 0,
            loop: number(item, "LOOP", 0, 1) !== 0,
            gain: Math.abs(number(item, "VOLPAN", 0, 1.0) * number(take, "VOLPAN", 2, 1.0)),
            fadeIn: fade("FADEIN"), fadeOut: fade("FADEOUT"),
            offset: Number(offsetLine?.args[0] ?? 0.0),
            offsetInQuarters: isDefined(offsetLine?.args[1]) ? Number(offsetLine.args[1]) : undefined,
            rate: Math.max(1e-3, number(take, "PLAYRATE", 0, 1.0)),
            source
        })
    }

    const readSource = (node: Node, pool: Map<string, NoteSource>, warnings: Array<string>): Option<AudioSource | NoteSource> => {
        const type = node.args.at(0) ?? ""
        if (type === "SECTION") {
            const inner = blocks(node, "SOURCE").at(0)
            if (!isDefined(inner)) {return Option.None}
            if ((number(node, "MODE", 0, 0) & 2) !== 0) {warnings.push("Reversed sections play forwards")}
            return readSource(inner, pool, warnings).flatMap(source => source.type === "audio"
                ? Option.wrap({...source, sectionStart: source.sectionStart + number(node, "STARTPOS", 0, 0.0)})
                : Option.None)
        }
        if (AudioTypes.includes(type)) {
            const file = line(node, "FILE")?.args.at(0)
            if (isDefined(file) && file.length > 0) {return Option.wrap({type: "audio", file, sectionStart: 0.0})}
            warnings.push("Items without a file are skipped")
            return Option.None
        }
        if (type === "MIDI" || type === "MIDIPOOL") {
            const guid = line(node, "POOLEDEVTS")?.args.at(0)
            if (!isDefined(line(node, "HASDATA"))) {
                const pooled = isDefined(guid) ? pool.get(guid) : undefined
                if (isDefined(pooled)) {return Option.wrap(pooled)}
                warnings.push(isDefined(line(node, "FILE"))
                    ? "MIDI items that reference a file are skipped" : "MIDI items without data are skipped")
                return Option.None
            }
            const source = readNotes(node)
            if (isDefined(guid)) {pool.set(guid, source)}
            return Option.wrap(source)
        }
        warnings.push(`${type === "VIDEO" ? "Video" : type} items are skipped`)
        return Option.None
    }

    const readNotes = (node: Node): NoteSource => {
        const ticksPerQuarter = Math.max(1, number(node, "HASDATA", 1, 960))
        const open = new Map<int, { time: number, velocity: number }>()
        const notes: Array<Note> = []
        let ticks = 0
        const close = (id: int): void => {
            const start = open.get(id)
            if (!isDefined(start)) {return}
            open.delete(id)
            const time = start.time / ticksPerQuarter
            notes.push({time, duration: ticks / ticksPerQuarter - time, key: id & 0x7f, velocity: start.velocity})
        }
        for (const event of node.children) {
            if (!/^[EeXx]m?$/.test(event.name)) {continue}
            ticks += Number(event.args[0] ?? 0)
            if (event.block || event.name[0].toUpperCase() !== "E") {continue}
            const [status, key, velocity] = event.args.slice(1, 4).map(hex => parseInt(hex, 16))
            const id = (status & 0x0f) << 7 | key
            if ((status & 0xf0) === 0x90 && velocity > 0) {
                close(id)
                if (!event.name.endsWith("m")) {open.set(id, {time: ticks, velocity: velocity / 127.0})}
            } else if ((status & 0xf0) === 0x80 || (status & 0xf0) === 0x90) {
                close(id)
            }
        }
        Array.from(open.keys()).forEach(close)
        const ownTempo = line(node, "IGNTEMPO")
        return {
            type: "notes", length: ticks / ticksPerQuarter,
            notes: notes.filter(note => note.duration > 0.0)
                .sort((noteA, noteB) => noteA.time - noteB.time || noteA.key - noteB.key),
            bpm: isDefined(ownTempo) && Number(ownTempo.args[0]) !== 0 ? Number(ownTempo.args[1]) : undefined
        }
    }

    const effects = (node: Node, nested: boolean = true): ReadonlyArray<Node> =>
        (nested ? blocks(node, "FXCHAIN").flatMap(chain => chain.children) : node.children)
            .filter(child => child.block && EffectTypes.includes(child.name))
    const blocks = (node: Node, name: string): ReadonlyArray<Node> =>
        node.children.filter(child => child.block && child.name === name)
    const line = (node: Node, name: string): Optional<Node> =>
        node.children.find(child => !child.block && child.name === name)
    const number = (node: Node, name: string, index: int, fallback: number): number => {
        const text = line(node, name)?.args[index]
        const value = isDefined(text) ? Number(text) : fallback
        return Number.isFinite(value) ? value : fallback
    }
}
