import css from "./ServerProjects.sass?inline"
import {createElement} from "@opendaw/lib-jsx"
import {
    DefaultObservableValue,
    Errors,
    isDefined,
    Nullable,
    Option,
    panic,
    RuntimeNotifier,
    Terminator,
    TimeSpan,
    unitValue,
    UUID
} from "@opendaw/lib-std"
import {Html} from "@opendaw/lib-dom"
import {Promises} from "@opendaw/lib-runtime"
import {NextcloudCredentials, NextcloudHandler, Project, ProjectMeta, SharedFolderSync} from "@opendaw/studio-core"
import {IconSymbol} from "@opendaw/studio-enums"
import {Dialog} from "@/ui/components/Dialog"
import {Dialogs} from "@/ui/components/dialogs"
import {Surface} from "@/ui/surface/Surface"
import {NextcloudDialogs} from "@/project/NextcloudDialogs"
import {enterRoom} from "@/service/StudioLiveRoomConnect"
import {readIdentity} from "@/service/RoomAwareness"
import type {StudioService} from "@/service/StudioService"

const className = Html.adoptStyleSheet(css, "ServerProjects")

// Server projects of this installation: every login has an area of its own, and there are shared areas with
// members. A project in a shared area is edited together in a stored room; the server keeps earlier versions of
// every project and moves deleted ones to a bin (see cloud-server in the installation's repository).
export namespace ServerProjects {
    export type Space = { id: string, name: string, kind: "own" | "shared", owner: Nullable<string>, members: ReadonlyArray<string> }
    export type Version = { id: string, time: string, user: string, size: number, name: Nullable<string> }
    export type Trashed = { id: string, time: string, user: string, uuid: string, name: Nullable<string> }
    export type AccessRequest = { id: string, time: string, name: string, email: string, message: string }
    type Session = { credentials: NextcloudCredentials, display: string, spaces: ReadonlyArray<Space>, admin: boolean }
    type Shared = { space: Space, uuid: UUID.Bytes, name: string, project: Project, dirty: boolean, saving: boolean }

    const AutosaveDelay = TimeSpan.seconds(45)
    const AssetPollInterval = TimeSpan.seconds(30)
    // The login page signs in once; its session cookie authenticates every request, so no password is kept here
    let session: Option<Session> = Option.None
    let shared: Nullable<Shared> = null
    // Name shown in the header and in shared rooms; empty while nobody is signed in
    export const displayName = new DefaultObservableValue<string>("")

    export const user = (): Option<string> => session.map(({credentials}) => credentials.username)
    export const sharedProject = (): Option<{ space: string, uuid: string, name: string }> => Option.wrap(shared)
        .map(({space, uuid, name}) => ({space: space.id, uuid: UUID.toString(uuid), name}))

    export const isSignedIn = (): boolean => session.nonEmpty()
    export const serverUrl = (): Option<string> => session.map(({credentials: {baseUrl}}) => baseUrl.replace(/\/+$/, ""))
    export const request = async <T, >(path: string, method: "GET" | "POST" | "PUT" | "DELETE" = "GET", body?: unknown): Promise<T> => {
        const {credentials: {baseUrl}} = session.unwrap("Not signed in")
        const response = await fetch(`${baseUrl.replace(/\/+$/, "")}/api/${path}`, {
            method, credentials: "same-origin", cache: "no-store",
            body: isDefined(body) ? JSON.stringify(body) : undefined
        })
        const value = await response.json().catch(() => ({}))
        return response.ok ? value as T : panic(typeof value.error === "string" ? value.error : `Server antwortet mit ${response.status}`)
    }
    const handlerOf = (space: string, signal?: AbortSignal): NextcloudHandler => {
        const {credentials} = session.unwrap("Not signed in")
        return new NextcloudHandler({
            ...credentials, baseUrl: `${credentials.baseUrl.replace(/\/+$/, "")}/s/${encodeURIComponent(space)}`
        }, signal)
    }

    // --- Without dialogs (also used by the agent bridge) ---

    const DefaultBaseUrl = `${location.origin}/cloud`
    // Takes over the session of the login page. False when nobody is signed in.
    export const resume = async (baseUrl: string = DefaultBaseUrl): Promise<boolean> => {
        const root = baseUrl.replace(/\/+$/, "")
        const response = await Promises.tryCatch(fetch(`${root}/api/session`, {credentials: "same-origin", cache: "no-store"})
            .then(async result => result.ok ? await result.json() as { user?: string, display?: string, admin?: boolean } : {}))
        if (response.status === "rejected" || typeof response.value.user !== "string") {
            session = Option.None
            return false
        }
        session = Option.wrap({credentials: {baseUrl: root, username: response.value.user, appPassword: ""}, display: response.value.display ?? response.value.user, spaces: [], admin: response.value.admin === true})
        displayName.setValue(response.value.display ?? response.value.user)
        const result = await Promises.tryCatch(spaces())
        if (result.status === "rejected") {
            session = Option.None
            return false
        }
        return true
    }
    // Signs in with name and password (agent bridge); people use the login page
    export const login = async ({baseUrl, username, appPassword}: NextcloudCredentials): Promise<ReadonlyArray<Space>> => {
        const root = baseUrl.replace(/\/+$/, "")
        const response = await fetch(`${root}/api/login`, {
            method: "POST", credentials: "same-origin", cache: "no-store", body: JSON.stringify({name: username, password: appPassword})
        })
        if (!response.ok) {return panic("Name oder Passwort stimmen nicht.")}
        return await resume(root) ? session.unwrap().spaces : panic("Anmeldung fehlgeschlagen")
    }
    export const logout = async (): Promise<void> => {
        const base = serverUrl().unwrapOrElse(() => DefaultBaseUrl)
        session = Option.None
        await Promises.tryCatch(fetch(`${base}/api/logout`, {method: "POST", credentials: "same-origin", cache: "no-store"}))
    }
    // Ends the session and leads to the login page; asks first when the open project has unsaved changes
    export const signOut = async (service: StudioService): Promise<void> => {
        if (!await service.projectProfileService.approveLosingChanges()) {return}
        await logout()
        location.assign("/login")
    }
    export const setDisplayName = async (value: string): Promise<string> => {
        const {display} = await request<{ display: string }>("account", "POST", {display: value})
        session = session.map(current => ({...current, display}))
        displayName.setValue(display)
        return display
    }
    export const changePassword = (current: string, password: string): Promise<void> =>
        request("account/password", "POST", {current, password})
    export const isAdmin = (): boolean => session.mapOr(({admin}) => admin, false)
    export const accessRequests = (): Promise<ReadonlyArray<AccessRequest>> => request("access-requests")
    export const settleAccessRequest = (id: string): Promise<void> => request(`access-requests/${encodeURIComponent(id)}`, "DELETE")
    export const spaces = async (): Promise<ReadonlyArray<Space>> => {
        const result = await request<{ spaces: ReadonlyArray<Space> }>("me")
        session = session.map(current => ({...current, spaces: result.spaces}))
        return result.spaces
    }
    export const createSpace = (name: string, members: ReadonlyArray<string>): Promise<Space> =>
        request<Space>("spaces", "POST", {name, members})
    export const projects = (space: string): Promise<ReadonlyArray<SharedFolderSync.Listing>> =>
        SharedFolderSync.listProjects(handlerOf(space))
    export const copy = (from: string, uuid: string, to: string, name?: string): Promise<{ uuid: string, name: string }> =>
        request("copy", "POST", {from, uuid, to, name})
    export const versions = (space: string, uuid: string): Promise<ReadonlyArray<Version>> =>
        request(`spaces/${encodeURIComponent(space)}/projects/${uuid}/versions`)
    export const restoreVersion = (space: string, uuid: string, version: string): Promise<void> =>
        request(`spaces/${encodeURIComponent(space)}/projects/${uuid}/restore`, "POST", {version})
    export const trash = (space: string): Promise<ReadonlyArray<Trashed>> => request(`spaces/${encodeURIComponent(space)}/trash`)
    export const restoreTrash = (space: string, id: string): Promise<{ uuid: string }> =>
        request(`spaces/${encodeURIComponent(space)}/trash/${encodeURIComponent(id)}/restore`, "POST")

    // Stores the open project in an area (not for a project that is open in a shared room: see saveShared)
    export const upload = (service: StudioService, space: string): Promise<number> =>
        SharedFolderSync.saveProject(handlerOf(space), service.profile, () => {})

    // Opens a project of a shared area in its stored room. The first participant fills the room from the project
    // on the server; later ones find the room as it was left. Own edits are written back to the server after a
    // pause, so the area always holds a recent version and the files that were added.
    export const openShared = async (service: StudioService, spaceId: string, uuid: UUID.Bytes,
                                     progress: (value: unitValue) => void = () => {},
                                     signal?: AbortSignal): Promise<Project> => {
        const {display, spaces} = session.unwrap("Not signed in")
        const space = spaces.find(({id}) => id === spaceId) ?? panic("Bereich nicht gefunden")
        const handler = handlerOf(spaceId, signal)
        const profile = await SharedFolderSync.openProject(service, handler, uuid, progress, signal)
        // The server's catalog holds the name: a copy made on the server is renamed there, not inside the project file
        const name = (await projects(spaceId)).find(listing => UUID.equals(listing.uuid, uuid))?.entry.meta.name ?? profile.meta.name
        const {room} = await request<{ room: string }>(
            `spaces/${encodeURIComponent(spaceId)}/projects/${UUID.toString(uuid)}/room`, "POST")
        const joined = await enterRoom(service, {roomName: room, userName: display, userColor: readIdentity().color},
            {source: Option.wrap(profile.project), silent: true, displayName: name})
        const project = joined.unwrapOrElse(() => panic("Der Raum ist nicht erreichbar"))
        const context: Shared = {space, uuid, name, project, dirty: false, saving: false}
        shared = context
        const lifecycle = new Terminator()
        project.own(lifecycle)
        await Promises.tryCatch(SharedFolderSync.fetchMissingAssets(handlerOf(spaceId), project))
        let timer: ReturnType<typeof setTimeout> | undefined
        lifecycle.own(project.editing.subscribe(() => {
            context.dirty = true
            clearTimeout(timer)
            timer = setTimeout(() => {saveShared(service).catch(error => console.warn("[ServerProjects] autosave", error))},
                AutosaveDelay.millis())
        }))
        const poll = setInterval(() => {
            Promises.tryCatch(SharedFolderSync.fetchMissingAssets(handlerOf(spaceId), project)).finally()
        }, AssetPollInterval.millis())
        lifecycle.own({
            terminate: () => {
                clearTimeout(timer)
                clearInterval(poll)
                if (shared === context) {shared = null}
            }
        })
        return project
    }

    // Writes the room project back to its place in the shared area. The server keeps the replaced version.
    export const saveShared = async (service: StudioService,
                                     onProgress: (progress: SharedFolderSync.SyncProgress) => void = () => {}): Promise<number> => {
        const context = shared ?? panic("Kein gemeinsames Projekt offen")
        if (context.saving) {return 0}
        context.saving = true
        context.dirty = false
        const profile = service.profile
        const meta: ProjectMeta = Object.assign(ProjectMeta.copy(profile.meta), {name: context.name, modified: new Date().toISOString()})
        const result = await Promises.tryCatch(SharedFolderSync.saveProject(handlerOf(context.space.id),
            {uuid: context.uuid, project: context.project, meta, cover: profile.cover}, onProgress))
        context.saving = false
        if (result.status === "rejected") {
            context.dirty = true
            return panic(String(result.error))
        }
        return result.value
    }

    // --- Dialogs ---

    // There is one login for everything: the login page. Without a session it opens in a new tab, so nothing here is lost.
    export const ensureSession = async (): Promise<boolean> => {
        if (session.nonEmpty() || await resume()) {return true}
        const approved = await Dialogs.approve({
            headline: "Anmeldung nötig",
            message: "Du bist nicht (mehr) angemeldet. Die Login-Seite öffnet sich in einem neuen Tab; danach hier noch einmal versuchen. Dein Projekt bleibt offen.",
            approveText: "Login-Seite öffnen", cancelText: "Abbrechen", reverse: true
        })
        if (approved) {window.open("/login", "_blank")}
        return false
    }
    const when = (time: string): string => {
        const date = new Date(time)
        return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("de-DE", {dateStyle: "short", timeStyle: "short"})
    }
    const spaceLabel = ({name, kind, members}: Space): string => kind === "own" ? "Mein Bereich (nur ich)" : `${name} · ${members.join(", ")}`
    const button = (text: string, onclick: () => unknown, primary: boolean = false): HTMLButtonElement =>
        <button className={primary ? "plain primary" : "plain"} onclick={() => {onclick()}}>{text}</button>
    const failed = async (error: unknown): Promise<void> => {
        if (Errors.isAbort(error)) {return}
        console.warn(error)
        await Dialogs.info({headline: "Das hat nicht geklappt", message: error instanceof Error ? error.message : String(error)})
    }
    const busy = async <T, >(message: string, task: (progress: (value: unitValue) => void, signal: AbortSignal) => Promise<T>): Promise<Option<T>> => {
        const abort = new AbortController()
        const progress = new DefaultObservableValue<unitValue>(0.0)
        const notifier = RuntimeNotifier.progress({headline: "Server-Projekte", message, progress, cancel: () => abort.abort()})
        const result = await Promises.tryCatch(task(value => progress.setValue(value), abort.signal))
        notifier.terminate()
        if (result.status === "rejected") {
            await failed(result.error)
            return Option.None
        }
        return Option.wrap(result.value)
    }
    const quiet = async <T, >(task: () => Promise<T>): Promise<Option<T>> => {
        const result = await Promises.tryCatch(task())
        if (result.status === "rejected") {
            await failed(result.error)
            return Option.None
        }
        return Option.wrap(result.value)
    }
    const askText = (headline: string, label: string, value: string = ""): Promise<Option<string>> => {
        const {resolve, promise} = Promise.withResolvers<Option<string>>()
        const input: HTMLInputElement = <input className="default" type="text" value={value} style={{width: "100%"}}/>
        const approve = () => {
            const text = input.value.trim()
            if (text.length === 0) {return false}
            resolve(Option.wrap(text))
            return true
        }
        const dialog: HTMLDialogElement = (
            <Dialog headline={headline} icon={IconSymbol.Nextcloud} cancelable={true} onCancel={() => resolve(Option.None)}
                    buttons={[
                        {text: "Abbrechen", onClick: handler => {resolve(Option.None); handler.close()}},
                        {text: "OK", primary: true, onClick: handler => {if (approve()) {handler.close()}}}
                    ]}>
                <div style={{padding: "1em 0", minWidth: "24em", display: "grid", rowGap: "0.5em"}}>
                    <div>{label}</div>
                    {input}
                </div>
            </Dialog>
        )
        dialog.onkeydown = event => {if (event.code === "Enter" && approve()) {dialog.close()}}
        Surface.get().flyout.appendChild(dialog)
        dialog.showModal()
        input.focus()
        return promise
    }
    const chooseSpace = async (headline: string, message: string, exclude?: string): Promise<Option<Space>> => {
        const available = session.unwrap().spaces.filter(({id}) => id !== exclude)
        if (available.length === 0) {
            await Dialogs.info({headline, message: "Es gibt keinen anderen Bereich. Lege zuerst einen geteilten Bereich an."})
            return Option.None
        }
        const {resolve, promise} = Promise.withResolvers<Option<Space>>()
        const dialog: HTMLDialogElement = (
            <Dialog headline={headline} icon={IconSymbol.Nextcloud} cancelable={true} growWidth={true} onCancel={() => resolve(Option.None)}
                    buttons={[{text: "Abbrechen", onClick: handler => {resolve(Option.None); handler.close()}}]}>
                <div className={className} style={{padding: "1em 0"}}>
                    <div className="note">{message}</div>
                    {available.map(space => button(spaceLabel(space), () => {
                        resolve(Option.wrap(space))
                        dialog.close()
                    }))}
                </div>
            </Dialog>
        )
        Surface.get().flyout.appendChild(dialog)
        dialog.showModal()
        return promise
    }

    // The account: who is signed in, display name and password
    export const account = async (service: StudioService): Promise<void> => {
        if (!await ensureSession()) {return}
        const {credentials: {username}, display} = session.unwrap()
        const field = (type: string, key: string, autocomplete: string, value: string = ""): HTMLInputElement => {
            const input: HTMLInputElement = <input className="default" type={type} value={value}/>
            input.autocomplete = autocomplete as AutoFill
            input.dataset.account = key
            return input
        }
        const name = field("text", "display", "nickname", display)
        name.maxLength = 40
        const current = field("password", "current", "current-password")
        const next = field("password", "next", "new-password")
        const repeat = field("password", "repeat", "new-password")
        const nameStatus: HTMLElement = <div className="status" data-account="display-status"/>
        const passwordStatus: HTMLElement = <div className="status" data-account="password-status"/>
        const report = (target: HTMLElement, text: string, error: boolean = false): void => {
            target.textContent = text
            target.classList.toggle("error", error)
        }
        const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error)
        const saveName = async (): Promise<void> => {
            const result = await Promises.tryCatch(setDisplayName(name.value))
            if (result.status === "rejected") {return report(nameStatus, messageOf(result.error), true)}
            name.value = result.value
            report(nameStatus, "Gespeichert")
        }
        const savePassword = async (): Promise<void> => {
            if (next.value !== repeat.value) {return report(passwordStatus, "Die beiden neuen Passwörter stimmen nicht überein.", true)}
            const result = await Promises.tryCatch(changePassword(current.value, next.value))
            if (result.status === "rejected") {return report(passwordStatus, messageOf(result.error), true)}
            for (const input of [current, next, repeat]) {input.value = ""}
            report(passwordStatus, "Passwort geändert")
        }
        const dialog: HTMLDialogElement = (
            <Dialog headline="Konto" icon={IconSymbol.UserFolder} cancelable={true} growWidth={true}
                    buttons={[
                        {
                            text: "Abmelden", onClick: async handler => {
                                handler.close()
                                await signOut(service)
                            }
                        },
                        {text: "Schließen", onClick: handler => handler.close()}
                    ]}>
                <div className={Html.buildClassList(className, "account")} style={{padding: "1em 0"}}>
                    <label>Zugang</label>
                    <div data-account="user">{username}</div>
                    <label>Anzeigename</label>
                    {name}
                    <div className="action">{button("Speichern", saveName, true)}{nameStatus}</div>
                    <hr/>
                    <label>Aktuelles Passwort</label>
                    {current}
                    <label>Neues Passwort</label>
                    {next}
                    <label>Neues Passwort wiederholen</label>
                    {repeat}
                    <div className="action">{button("Passwort ändern", savePassword, true)}{passwordStatus}</div>
                </div>
            </Dialog>
        )
        Surface.get().flyout.appendChild(dialog)
        dialog.showModal()
    }

    // "Server-Projekte → Öffnen...": areas on top, the projects of the chosen area below
    // The surface shows one flyout at a time: anything that opens another dialog closes this one and reopens it after
    export const browse = async (service: StudioService, spaceId?: string): Promise<void> => {
        if (!await ensureSession()) {return}
        const {credentials: {username}} = session.unwrap()
        let current: Space = session.unwrap().spaces.find(({id}) => id === spaceId) ?? session.unwrap().spaces[0]
        const aside = async (task: () => Promise<unknown>): Promise<void> => {
            dialog.close()
            await task()
            await browse(service, current.id)
        }
        const rows: HTMLElement = <div className="rows"/>
        const note: HTMLElement = <div className="note"/>
        const select: HTMLSelectElement = <select/>
        const fillSpaces = () => {
            select.replaceChildren(...session.unwrap().spaces.map(space =>
                <option value={space.id} selected={space.id === current.id}>{spaceLabel(space)}</option>))
        }
        const reload = async (): Promise<void> => {
            note.textContent = current.kind === "own"
                ? "Nur du siehst und änderst diese Projekte. „Öffnen“ holt eine Fassung in diesen Browser."
                : "Alle Mitglieder arbeiten im selben Raum am Projekt. Frühere Stände bleiben als Versionen erhalten, Gelöschtes liegt im Papierkorb."
            rows.replaceChildren(<div className="empty">Lade...</div>)
            const result = await Promises.tryCatch(projects(current.id))
            if (result.status === "rejected") {
                rows.replaceChildren(<div className="empty">{`Nicht erreichbar: ${String(result.error)}`}</div>)
                return
            }
            const listings = result.value.toSorted((left, right) =>
                String(right.entry.meta.modified).localeCompare(String(left.entry.meta.modified)))
            if (listings.length === 0) {
                rows.replaceChildren(<div className="empty">Hier liegt noch kein Projekt. Mit „Server-Projekte → Hochladen...“ oder „Kopieren“ aus einem anderen Bereich kommt eines hinein.</div>)
                return
            }
            rows.replaceChildren(...listings.flatMap(listing => {
                const {uuid, entry} = listing
                const id = UUID.toString(uuid)
                const open = current.kind === "own"
                    ? button("Öffnen", () => {dialog.close(); openOwn(service, current, listing)}, true)
                    : button("Gemeinsam bearbeiten", () => {dialog.close(); openSharedWithDialog(service, current, listing)}, true)
                return [
                    <div className="name" title={entry.meta.name}>{entry.meta.name}</div>,
                    <div className="time">{when(entry.meta.modified)}</div>,
                    <div className="actions">
                        {open}
                        {button("Kopieren...", () => aside(async () => {
                            const target = await chooseSpace("Projekt kopieren",
                                `„${entry.meta.name}“ wird als eigenes Projekt in den gewählten Bereich kopiert. Die Fassung hier bleibt, wie sie ist.`, current.id)
                            if (target.isEmpty()) {return}
                            const done = await quiet(() => copy(current.id, id, target.unwrap().id))
                            if (done.isEmpty()) {return}
                            await Dialogs.info({headline: "Kopiert", message: `„${done.unwrap().name}“ liegt jetzt in „${spaceLabel(target.unwrap())}“.`})
                        }))}
                        {button("Versionen...", () => aside(async () => {
                            const version = await showVersions(current, id, entry.meta.name)
                            if (version.isEmpty()) {return}
                            const approved = await Dialogs.approve({
                                headline: "Version zurückholen?",
                                message: `Der Stand vom ${when(version.unwrap().time)} wird der aktuelle. Wer das Projekt gerade gemeinsam offen hat, sollte es schließen und neu öffnen.`
                            })
                            if (!approved) {return}
                            await quiet(() => restoreVersion(current.id, id, version.unwrap().id))
                        }))}
                        {button("Löschen", () => aside(async () => {
                            const approved = await Dialogs.approve({
                                headline: "Projekt löschen?",
                                message: `„${entry.meta.name}“ wandert in den Papierkorb dieses Bereichs und lässt sich von dort zurückholen.`
                            })
                            if (!approved) {return}
                            await quiet(() => SharedFolderSync.deleteProject(handlerOf(current.id), uuid))
                        }))}
                    </div>
                ]
            }))
        }
        select.onchange = () => {
            current = session.unwrap().spaces.find(({id}) => id === select.value) ?? current
            reload().finally()
        }
        const dialog: HTMLDialogElement = (
            <Dialog headline={`Server-Projekte · angemeldet als ${username}`} icon={IconSymbol.Nextcloud} cancelable={true} growWidth={true}
                    buttons={[
                        {
                            text: "Abmelden", onClick: async handler => {
                                handler.close()
                                await signOut(service)
                            }
                        },
                        {text: "Schließen", onClick: handler => handler.close()}
                    ]}>
                <div className={className} style={{padding: "1em 0"}}>
                    <div className="bar">
                        <span>Bereich:</span>
                        {select}
                        {button("Neuer geteilter Bereich...", () => aside(async () => {
                            const name = await askText("Neuer geteilter Bereich", "Name des Bereichs, z. B. „Oliver + Lisa“")
                            if (name.isEmpty()) {return}
                            const members = await askText("Mitglieder", "Zugangsnamen der anderen Mitglieder, mit Komma getrennt (du bist immer dabei)")
                            if (members.isEmpty()) {return}
                            const created = await quiet(() => createSpace(name.unwrap(),
                                members.unwrap().split(",").map(member => member.trim()).filter(member => member.length > 0)))
                            if (created.isEmpty()) {return}
                            await spaces()
                            current = created.unwrap()
                        }))}
                        {button("Papierkorb...", () => aside(async () => {
                            const entry = await showTrash(current)
                            if (entry.isEmpty()) {return}
                            await quiet(() => restoreTrash(current.id, entry.unwrap().id))
                        }))}
                        {isAdmin() ? button("Zugangsanfragen...", () => aside(() => showRequests())) : false}
                    </div>
                    {note}
                    {rows}
                </div>
            </Dialog>
        )
        fillSpaces()
        Surface.get().flyout.appendChild(dialog)
        dialog.showModal()
        await reload()
    }

    const openOwn = async (service: StudioService, space: Space, {uuid, entry}: SharedFolderSync.Listing): Promise<void> => {
        const profile = await busy(`„${entry.meta.name}“ wird geöffnet...`, (progress, signal) =>
            SharedFolderSync.openProject(service, handlerOf(space.id, signal), uuid, progress, signal))
        if (profile.isEmpty()) {return}
        profile.unwrap().updateMetaData("name", entry.meta.name)
        await NextcloudDialogs.store(service, profile.unwrap())
    }

    const openSharedWithDialog = async (service: StudioService, space: Space, {uuid, entry}: SharedFolderSync.Listing): Promise<void> => {
        if (!isDefined(window.RTCPeerConnection)) {
            await Dialogs.info({headline: "Gemeinsam bearbeiten", message: "Dieser Browser kann keine Räume (WebRTC fehlt oder ist abgeschaltet)."})
            return
        }
        if (!await service.projectProfileService.approveLosingChanges()) {return}
        await busy(`„${entry.meta.name}“ wird gemeinsam geöffnet...`, (progress, signal) =>
            openShared(service, space.id, uuid, progress, signal))
    }

    const showVersions = async (space: Space, uuid: string, name: string): Promise<Option<Version>> => {
        const list = await quiet(() => versions(space.id, uuid))
        if (list.isEmpty()) {return Option.None}
        const {resolve, promise} = Promise.withResolvers<Option<Version>>()
        const dialog: HTMLDialogElement = (
            <Dialog headline={`Versionen von „${name}“`} icon={IconSymbol.Nextcloud} cancelable={true} growWidth={true} onCancel={() => resolve(Option.None)}
                    buttons={[{text: "Schließen", onClick: handler => {resolve(Option.None); handler.close()}}]}>
                <div className={className} style={{padding: "1em 0"}}>
                    <div className="note">Jedes Hochladen und jedes Speichern aus dem gemeinsamen Raum hebt den Stand davor hier auf. Zurückholen ersetzt den aktuellen Stand; der wird dabei selbst zur Version.</div>
                    <div className="rows">
                        {list.unwrap().length === 0
                            ? <div className="empty">Noch keine früheren Stände.</div>
                            : list.unwrap().flatMap(version => [
                                <div className="name">{`${when(version.time)} · gespeichert von ${version.user}`}</div>,
                                <div className="time">{`${Math.max(1, Math.round(version.size / 1024))} kB`}</div>,
                                <div className="actions">
                                    {button("Zurückholen", () => {
                                        resolve(Option.wrap(version))
                                        dialog.close()
                                    })}
                                </div>
                            ])}
                    </div>
                </div>
            </Dialog>
        )
        Surface.get().flyout.appendChild(dialog)
        dialog.showModal()
        return promise
    }

    const showRequests = async (): Promise<void> => {
        const list = await quiet(() => accessRequests())
        if (list.isEmpty()) {return}
        const {resolve, promise} = Promise.withResolvers<Option<AccessRequest>>()
        const dialog: HTMLDialogElement = (
            <Dialog headline="Zugangsanfragen" icon={IconSymbol.Nextcloud} cancelable={true} growWidth={true} onCancel={() => resolve(Option.None)}
                    buttons={[{text: "Schließen", onClick: handler => {resolve(Option.None); handler.close()}}]}>
                <div className={className} style={{padding: "1em 0"}}>
                    <div className="note">Anfragen von der Login-Seite. Einen Zugang legst du auf dem Server mit „daw-user add name“ an und schickst die Daten selbst zu; „Erledigt“ nimmt die Anfrage aus der Liste.</div>
                    <div className="rows">
                        {list.unwrap().length === 0
                            ? <div className="empty">Keine offenen Anfragen.</div>
                            : list.unwrap().flatMap(entry => [
                                <div className="name" title={entry.message}>{`${entry.name} · ${entry.email}${entry.message.length > 0 ? ` · ${entry.message}` : ""}`}</div>,
                                <div className="time">{when(entry.time)}</div>,
                                <div className="actions">
                                    {button("Erledigt", () => {
                                        resolve(Option.wrap(entry))
                                        dialog.close()
                                    })}
                                </div>
                            ])}
                    </div>
                </div>
            </Dialog>
        )
        Surface.get().flyout.appendChild(dialog)
        dialog.showModal()
        const settled = await promise
        if (settled.isEmpty()) {return}
        await quiet(() => settleAccessRequest(settled.unwrap().id))
        return showRequests()
    }

    const showTrash = async (space: Space): Promise<Option<Trashed>> => {
        const list = await quiet(() => trash(space.id))
        if (list.isEmpty()) {return Option.None}
        const {resolve, promise} = Promise.withResolvers<Option<Trashed>>()
        const dialog: HTMLDialogElement = (
            <Dialog headline={`Papierkorb · ${spaceLabel(space)}`} icon={IconSymbol.Nextcloud} cancelable={true} growWidth={true} onCancel={() => resolve(Option.None)}
                    buttons={[{text: "Schließen", onClick: handler => {resolve(Option.None); handler.close()}}]}>
                <div className={className} style={{padding: "1em 0"}}>
                    <div className="rows">
                        {list.unwrap().length === 0
                            ? <div className="empty">Der Papierkorb ist leer.</div>
                            : list.unwrap().flatMap(entry => [
                                <div className="name">{entry.name ?? "Projekt"}</div>,
                                <div className="time">{`gelöscht ${when(entry.time)} von ${entry.user}`}</div>,
                                <div className="actions">
                                    {button("Zurückholen", () => {
                                        resolve(Option.wrap(entry))
                                        dialog.close()
                                    })}
                                </div>
                            ])}
                    </div>
                </div>
            </Dialog>
        )
        Surface.get().flyout.appendChild(dialog)
        dialog.showModal()
        return promise
    }

    // "Server-Projekte → Hochladen...": a shared project is written back to its place; any other project goes to
    // an area of the user's choice (the own one first)
    export const save = async (service: StudioService): Promise<void> => {
        if (!service.hasProfile) {
            await RuntimeNotifier.info({headline: "Server-Projekte", message: "Bitte zuerst ein Projekt öffnen oder anlegen."})
            return
        }
        if (!await ensureSession()) {return}
        const name = shared !== null ? shared.name : service.profile.meta.name
        let target: Nullable<Space> = null
        if (shared === null) {
            const chosen = await chooseSpace("Auf den Server laden", `In welchen Bereich soll „${name}“?`)
            if (chosen.isEmpty()) {return}
            target = chosen.unwrap()
        }
        const progressValue = new DefaultObservableValue<unitValue>(0.0)
        const abort = new AbortController()
        const notifier = RuntimeNotifier.progress({
            headline: "Auf den Server laden", message: `„${name}“ wird hochgeladen...`, progress: progressValue,
            cancel: () => abort.abort()
        })
        const onProgress = ({value, label}: SharedFolderSync.SyncProgress) => {
            progressValue.setValue(value)
            notifier.message = label
        }
        const result = await Promises.tryCatch(target === null
            ? saveShared(service, onProgress)
            : SharedFolderSync.saveProject(handlerOf(target.id, abort.signal), service.profile, onProgress, abort.signal))
        notifier.terminate()
        if (result.status === "rejected") {return failed(result.error)}
        await RuntimeNotifier.info({
            headline: "Auf dem Server gespeichert",
            message: result.value > 0
                ? `„${name}“ hochgeladen.\nACHTUNG: ${result.value} Datei(en) konnten nicht hochgeladen werden; das Projekt auf dem Server ist unvollständig. Details in der Konsole.`
                : `„${name}“ liegt in „${spaceLabel(target ?? shared!.space)}“. Der Stand davor bleibt als Version erhalten.`
        })
    }
}
