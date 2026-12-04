import {isDefined, Nullable, RuntimeNotifier, Terminable, Terminator} from "@opendaw/lib-std"
import {PPQN} from "@opendaw/lib-dsp"
import {StudioService} from "@/service/StudioService"

// Follows an Ableton Link session through the local Basalt Link Bridge (a browser cannot speak Link's UDP itself)
export namespace LinkSync {
    type State = {
        type: "state", time: number, tempo: number, beat: number, phase: number, quantum: number
        playing: boolean, peers: number
    }
    type Pong = { type: "pong", id: number, time: number }
    type Channels = { type: "channels", list: ReadonlyArray<Channel>, listenPeer: string, listenName: string }
    export type Channel = { peer: string, name: string }
    export type Status = {
        connected: boolean, peers: number, tempo: number, playing: boolean, offsetMillis: number
        // What is heard of the channel listened to: delay against the session's beat grid, buffer, dropouts
        listenDelayMillis: number, listenBufferMillis: number, listenUnderruns: number, listenBlocks: number
        listenLevel: number, listenHertz: number
    }

    const BridgeUrl = "ws://127.0.0.1:17890"
    const MinLeadMillis = 60
    const lifecycle = new Terminator()
    let socket: Nullable<WebSocket> = null
    let last: Nullable<State> = null
    let offsetMicros = 0
    let bestRoundTrip = Number.POSITIVE_INFINITY
    let pingId = 0
    let pingSentAt = 0
    let applyingTempo = false
    let engineChangeByLink = false
    let startTimer: Nullable<ReturnType<typeof setTimeout>> = null
    let announcedPeers = -1
    let tapNode: Nullable<AudioWorkletNode> = null
    let tappedSource: Nullable<AudioNode> = null
    let tapModule: Nullable<Promise<void>> = null
    let available: ReadonlyArray<Channel> = []
    let wanted: Nullable<Channel> = null
    let playNode: Nullable<AudioWorkletNode> = null
    let playModule: Nullable<Promise<void>> = null
    let playReport = {bufferedMillis: 0, underruns: 0, level: 0, hertz: 0}
    let lateMillis = 0
    let listenBlocks = 0

    // Plays a received Link Audio channel: a short buffer evens out the bursts of the network, the read speed
    // follows the sender's sample rate and is trimmed by up to half a percent so the buffer neither runs dry nor grows
    const PlayProcessor = `
        class BasaltLinkPlay extends AudioWorkletProcessor {
            constructor() {
                super()
                this.size = 1 << 17
                this.left = new Float32Array(this.size)
                this.right = new Float32Array(this.size)
                this.write = 0
                this.read = 0
                this.fill = 0
                this.smooth = 0
                this.sourceRate = sampleRate
                this.primed = false
                this.underruns = 0
                this.sinceReport = 0
                this.squares = 0
                this.crossings = 0
                this.previous = 0
                this.port.onmessage = event => this.push(event.data)
            }
            push({data, rate, channels}) {
                if (rate !== this.sourceRate) {
                    this.sourceRate = rate
                    this.read = this.write
                    this.fill = 0
                    this.primed = false
                }
                const frames = data.length / channels
                const mask = this.size - 1
                for (let frame = 0; frame < frames; frame++) {
                    this.left[this.write] = data[frame * channels] / 32768
                    this.right[this.write] = data[frame * channels + (channels > 1 ? 1 : 0)] / 32768
                    this.write = (this.write + 1) & mask
                }
                this.fill += frames
            }
            process(inputs, outputs) {
                const output = outputs[0]
                const left = output[0]
                const right = output.length > 1 ? output[1] : output[0]
                const target = 0.08 * this.sourceRate
                const mask = this.size - 1
                if (!this.primed && this.fill >= target) {
                    this.primed = true
                    this.smooth = this.fill
                }
                if (this.primed && this.fill > target + 0.25 * this.sourceRate) {
                    const skip = Math.floor(this.fill - target)
                    this.read = (this.read + skip) & mask
                    this.fill -= skip
                    this.smooth = this.fill
                }
                if (this.primed) {
                    this.smooth += (this.fill - this.smooth) * 0.002
                    const error = (this.smooth - target) / this.sourceRate
                    const step = this.sourceRate / sampleRate * (1 + Math.max(-0.005, Math.min(0.005, error * 0.05)))
                    for (let index = 0; index < left.length; index++) {
                        if (this.fill < 2) {
                            this.primed = false
                            this.underruns++
                            break
                        }
                        const whole = Math.floor(this.read)
                        const fraction = this.read - whole
                        const next = (whole + 1) & mask
                        left[index] = this.left[whole] + (this.left[next] - this.left[whole]) * fraction
                        right[index] = this.right[whole] + (this.right[next] - this.right[whole]) * fraction
                        this.read += step
                        if (this.read >= this.size) {this.read -= this.size}
                        this.fill -= step
                    }
                }
                for (let index = 0; index < left.length; index++) {
                    this.squares += left[index] * left[index]
                    if (this.previous < 0 && left[index] >= 0) {this.crossings++}
                    this.previous = left[index]
                }
                this.sinceReport += left.length
                if (this.sinceReport >= sampleRate / 2) {
                    this.port.postMessage({
                        bufferedMillis: this.fill / this.sourceRate * 1000, underruns: this.underruns,
                        level: Math.sqrt(this.squares / this.sinceReport), hertz: this.crossings * sampleRate / this.sinceReport
                    })
                    this.sinceReport = 0
                    this.squares = 0
                    this.crossings = 0
                }
                return true
            }
        }
        registerProcessor("basalt-link-play", BasaltLinkPlay)`

    // Collects the engine output in blocks of 512 frames as interleaved int16 for the Link Audio channel
    const TapProcessor = `
        class BasaltLinkTap extends AudioWorkletProcessor {
            constructor() {
                super()
                this.block = new Int16Array(1024)
                this.fill = 0
                this.start = 0
            }
            process(inputs) {
                const input = inputs[0]
                if (input === undefined || input.length === 0) {return true}
                const left = input[0]
                const right = input.length > 1 ? input[1] : input[0]
                if (this.fill === 0) {this.start = currentTime}
                for (let index = 0; index < left.length; index++) {
                    this.block[this.fill++] = Math.max(-1, Math.min(1, left[index])) * 32767
                    this.block[this.fill++] = Math.max(-1, Math.min(1, right[index])) * 32767
                }
                if (this.fill >= 1024) {
                    const data = this.block.slice(0, this.fill)
                    this.port.postMessage({start: this.start, data}, [data.buffer])
                    this.fill = 0
                }
                return true
            }
        }
        registerProcessor("basalt-link-tap", BasaltLinkTap)`

    export const isActive = (): boolean => isDefined(socket)

    export const status = (): Status => ({
        connected: socket?.readyState === WebSocket.OPEN, peers: last?.peers ?? 0, tempo: last?.tempo ?? 0,
        playing: last?.playing ?? false, offsetMillis: offsetMicros / 1000,
        listenDelayMillis: lateMillis + playReport.bufferedMillis, listenBufferMillis: playReport.bufferedMillis,
        listenUnderruns: playReport.underruns, listenBlocks, listenLevel: playReport.level, listenHertz: playReport.hertz
    })

    // The session's beat grid in this browser's time: beat 0 was at `origin` (performance.now milliseconds)
    export const grid = (): Nullable<{ tempo: number, quantum: number, origin: number }> => {
        if (socket?.readyState !== WebSocket.OPEN || !isDefined(last) || last.tempo <= 0) {return null}
        const {tempo, quantum, beat, time} = last
        return {tempo, quantum, origin: (time - offsetMicros) / 1000 - beat * 60000 / tempo}
    }

    // With Link on, Play asks the session to start; Basalt then starts with everyone on the next bar.
    // Returns false when Link is off: the caller starts the engine itself.
    export const requestPlay = (): boolean => {
        if (socket?.readyState !== WebSocket.OPEN) {return false}
        send({type: "play", playing: true})
        return true
    }

    export const channels = (): ReadonlyArray<Channel> => available

    export const listening = (): Nullable<Channel> => wanted

    // Plays another participant's Link Audio channel on Basalt's output (null: stop listening)
    export const listen = (service: StudioService, channel: Nullable<Channel>): void => {
        wanted = channel
        send({type: "listen", peer: channel?.peer ?? "", name: channel?.name ?? ""})
        if (isDefined(channel)) {attachPlayer(service)} else {detachPlayer()}
    }

    export const toggle = (service: StudioService): void => {
        if (isActive()) {disconnect()} else {connect(service)}
    }

    const send = (message: object): void => {
        if (socket?.readyState === WebSocket.OPEN) {socket.send(JSON.stringify(message))}
    }

    const connect = (service: StudioService): void => {
        const connection = new WebSocket(BridgeUrl)
        socket = connection
        connection.binaryType = "arraybuffer"
        connection.onopen = () => {
            RuntimeNotifier.notify({message: "Link: mit dem Hilfsprogramm verbunden.", icon: "Info"})
            ping()
            const interval = setInterval(ping, 2000)
            lifecycle.own(Terminable.create(() => clearInterval(interval)))
            lifecycle.own(service.projectProfileService.catchupAndSubscribe(() => watchProject(service)))
            lifecycle.own(service.engine.isPlaying.subscribe(owner => onLocalTransport(service, owner.getValue())))
            const tapInterval = setInterval(() => attachTap(service), 1000)
            lifecycle.own(Terminable.create(() => {
                clearInterval(tapInterval)
                detachTap()
            }))
        }
        connection.onmessage = event => {
            if (event.data instanceof ArrayBuffer) {
                onAudio(service, event.data)
                return
            }
            const message: State | Pong | Channels = JSON.parse(event.data)
            if (message.type === "pong") {onPong(message)} else if (message.type === "state") {
                onState(service, message)
            } else if (message.type === "channels") {available = message.list}
        }
        connection.onclose = () => {
            const opened = isDefined(last)
            disconnect()
            RuntimeNotifier.notify(opened
                ? {message: "Link: Verbindung zum Hilfsprogramm getrennt.", icon: "Info"}
                : {
                    message: "Link: Hilfsprogramm nicht gefunden. Starte „Basalt Link Bridge“ auf diesem Rechner.",
                    icon: "Warning"
                })
        }
    }

    const disconnect = (): void => {
        const connection = socket
        socket = null
        last = null
        announcedPeers = -1
        bestRoundTrip = Number.POSITIVE_INFINITY
        available = []
        wanted = null
        detachPlayer()
        cancelStart()
        lifecycle.terminate()
        if (isDefined(connection)) {
            connection.onclose = null
            connection.close()
        }
    }

    const projectLifecycle = new Terminator()
    const watchProject = (service: StudioService): void => {
        projectLifecycle.terminate()
        if (!service.hasProfile) {return}
        const {timelineBox} = service.project
        projectLifecycle.own(timelineBox.bpm.subscribe(owner => {
            if (!applyingTempo) {send({type: "tempo", bpm: owner.getValue()})}
        }))
        if (isDefined(last)) {applyTempo(service, last.tempo)}
    }

    const ping = (): void => {
        pingId++
        pingSentAt = performance.now()
        send({type: "ping", id: pingId})
    }

    const onPong = (pong: Pong): void => {
        if (pong.id !== pingId) {return}
        const received = performance.now()
        const roundTrip = received - pingSentAt
        if (roundTrip > bestRoundTrip * 1.5 && roundTrip > 2) {return}
        bestRoundTrip = Math.min(bestRoundTrip, roundTrip)
        offsetMicros = pong.time - (pingSentAt + received) / 2 * 1000
    }

    const attachTap = (service: StudioService): void => {
        const source: Nullable<AudioNode> = service.engine.worklet.unwrapOrNull()
        if (source === tappedSource) {return}
        detachTap()
        if (!isDefined(source)) {return}
        const {audioContext} = service
        if (!isDefined(tapModule)) {
            const url = URL.createObjectURL(new Blob([TapProcessor], {type: "application/javascript"}))
            tapModule = audioContext.audioWorklet.addModule(url)
        }
        tappedSource = source
        tapModule.then(() => {
            if (tappedSource !== source || isDefined(tapNode)) {return}
            const node = new AudioWorkletNode(audioContext, "basalt-link-tap", {numberOfInputs: 1, numberOfOutputs: 0})
            node.port.onmessage = event => sendAudio(audioContext, event.data.start, event.data.data)
            source.connect(node)
            tapNode = node
        }, () => {tappedSource = null})
    }

    const detachTap = (): void => {
        if (isDefined(tapNode) && isDefined(tappedSource)) {
            tappedSource.disconnect(tapNode)
            tapNode.port.onmessage = null
        }
        tapNode = null
        tappedSource = null
    }

    const attachPlayer = (service: StudioService): void => {
        if (isDefined(playNode)) {return}
        const {audioContext} = service
        if (!isDefined(playModule)) {
            const url = URL.createObjectURL(new Blob([PlayProcessor], {type: "application/javascript"}))
            playModule = audioContext.audioWorklet.addModule(url)
        }
        playModule.then(() => {
            if (!isDefined(wanted) || isDefined(playNode)) {return}
            const node = new AudioWorkletNode(audioContext, "basalt-link-play",
                {numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2]})
            node.port.onmessage = event => playReport = event.data
            node.connect(audioContext.destination)
            playNode = node
        }, () => {playModule = null})
    }

    const detachPlayer = (): void => {
        if (isDefined(playNode)) {
            playNode.disconnect()
            playNode.port.onmessage = null
        }
        playNode = null
        playReport = {bufferedMillis: 0, underruns: 0, level: 0, hertz: 0}
        lateMillis = 0
        listenBlocks = 0
    }

    // Same layout as the blocks Basalt sends: time to be heard (µs, Link clock), sample rate, frames, channels, int16
    const onAudio = (service: StudioService, message: ArrayBuffer): void => {
        if (!isDefined(playNode) || message.byteLength < 16) {return}
        const view = new DataView(message)
        const heardAtMicros = view.getFloat64(0, true)
        const rate = view.getUint32(8, true)
        const frames = view.getUint16(12, true)
        const channelCount = view.getUint16(14, true)
        if (rate < 8000 || channelCount < 1 || channelCount > 2 || message.byteLength < 16 + frames * channelCount * 2) {return}
        const data = new Int16Array(message.slice(16, 16 + frames * channelCount * 2))
        playNode.port.postMessage({data, rate, channels: channelCount}, [data.buffer])
        listenBlocks++
        if (heardAtMicros > 0) {
            const {outputLatency, baseLatency} = service.audioContext
            const late = (linkNowMicros() - heardAtMicros) / 1000 + ((outputLatency ?? 0) + (baseLatency ?? 0)) * 1000
            lateMillis += (late - lateMillis) * (listenBlocks === 1 ? 1 : 0.02)
        }
    }

    const sendAudio = (audioContext: AudioContext, start: number, data: Int16Array): void => {
        if (socket?.readyState !== WebSocket.OPEN) {return}
        const {contextTime, performanceTime} = audioContext.getOutputTimestamp()
        if (!isDefined(contextTime) || !isDefined(performanceTime)) {return}
        const heardAtMicros = (performanceTime + (start - contextTime) * 1000) * 1000 + offsetMicros
        const message = new ArrayBuffer(16 + data.byteLength)
        const view = new DataView(message)
        view.setFloat64(0, heardAtMicros, true)
        view.setUint32(8, audioContext.sampleRate, true)
        view.setUint16(12, data.length / 2, true)
        view.setUint16(14, 2, true)
        new Int16Array(message, 16).set(data)
        socket.send(message)
    }

    const linkNowMicros = (): number => performance.now() * 1000 + offsetMicros

    const applyTempo = (service: StudioService, tempo: number): void => {
        if (!service.hasProfile) {return}
        const {editing, timelineBox} = service.project
        if (Math.abs(timelineBox.bpm.getValue() - tempo) < 0.005) {return}
        applyingTempo = true
        editing.modify(() => timelineBox.bpm.setValue(tempo), false)
        applyingTempo = false
    }

    const onState = (service: StudioService, state: State): void => {
        last = state
        if (state.peers !== announcedPeers) {
            announcedPeers = state.peers
            RuntimeNotifier.notify({
                message: `Link: ${state.peers} weitere Teilnehmer, ${state.tempo.toFixed(1)} BPM.`, icon: "Info"
            })
        }
        applyTempo(service, state.tempo)
        if (!service.hasProfile) {return}
        const playing = service.engine.isPlaying.getValue()
        if (state.playing && !playing && !isDefined(startTimer)) {
            scheduleStart(service, state)
        } else if (!state.playing) {
            cancelStart()
            if (playing) {
                engineChangeByLink = true
                service.engine.stop()
            }
        }
    }

    const scheduleStart = (service: StudioService, state: State): void => {
        const millisPerBeat = 60000 / state.tempo
        const ageMillis = (linkNowMicros() - state.time) / 1000
        const beatsLeft = (state.quantum - state.phase % state.quantum) % state.quantum
        const {outputLatency, baseLatency} = service.audioContext
        const latencyMillis = ((outputLatency ?? 0) + (baseLatency ?? 0)) * 1000
        let delay = beatsLeft * millisPerBeat - ageMillis - latencyMillis
        while (delay < MinLeadMillis) {delay += state.quantum * millisPerBeat}
        startTimer = setTimeout(() => {
            startTimer = null
            if (!service.hasProfile || !(last?.playing ?? false)) {return}
            const {engine, project: {timelineBox: {signature}}} = service
            const bar = PPQN.fromSignature(signature.nominator.getValue(), signature.denominator.getValue())
            engineChangeByLink = true
            engine.setPosition(Math.floor(engine.position.getValue() / bar) * bar)
            engine.play()
        }, delay)
    }

    const cancelStart = (): void => {
        if (isDefined(startTimer)) {
            clearTimeout(startTimer)
            startTimer = null
        }
    }

    const onLocalTransport = (service: StudioService, playing: boolean): void => {
        if (engineChangeByLink) {
            engineChangeByLink = false
            return
        }
        if (playing) {
            // A local start is handed to the session: stop, announce it, and start with everyone on the next bar
            engineChangeByLink = true
            service.engine.stop()
            send({type: "play", playing: true})
        } else {
            send({type: "play", playing: false})
        }
    }
}
