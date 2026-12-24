import {Errors, isDefined, Option, panic, RuntimeNotifier} from "@opendaw/lib-std"
import {Promises} from "@opendaw/lib-runtime"
import {Files} from "@opendaw/lib-dom"
import {ProjectSkeleton} from "@opendaw/studio-adapters"
import {FilePickerAcceptTypes} from "../FilePickerAcceptTypes"
import {DawProjectImport} from "../dawproject/DawProjectImporter"
import {SampleService} from "../samples"
import {ReaperProject} from "./ReaperProject"
import {ReaperImport} from "./ReaperImport"

export class ReaperService {
    static async importProject(sampleService: SampleService): Promise<Option<ProjectSkeleton>> {
        const {status, value: files, error} =
            await Promises.tryCatch(Files.open({types: [FilePickerAcceptTypes.ReaperProjectFileType]}))
        if (status === "rejected") {
            if (Errors.isAbort(error)) {return Option.None}
            return panic(String(error))
        }
        const file = files.at(0)
        if (!isDefined(file)) {return Option.None}
        const parsed = await Promises.tryCatch(file.text().then(ReaperProject.parse))
        if (parsed.status === "rejected") {
            console.warn(parsed.error)
            RuntimeNotifier.notify({message: "This is not a readable Reaper project.", icon: "Warning"})
            return Option.None
        }
        const reaper = parsed.value
        const usesAudio = reaper.tracks.some(track => track.items.some(item => item.source.type === "audio"))
        const folder = usesAudio && await RuntimeNotifier.approve({
            headline: "Reaper Project",
            message: `'${file.name}' plays audio files. Select the project's folder to import them as well.`,
            approveText: "Select Folder",
            cancelText: "Without Audio"
        }) ? await ReaperService.#openFolder() : []
        const dialog = RuntimeNotifier.progress({headline: "Importing Reaper Project..."})
        const importResult = await Promises.tryCatch(ReaperImport.toDawProject(reaper, ReaperService.#fileResolver(folder))
            .then(async ({project, resources, warnings, complete}) => {
                const result = await DawProjectImport.read(project, resources)
                complete(result.skeleton.boxGraph)
                return {...result, resources, warnings}
            }))
        if (importResult.status === "rejected") {
            dialog.terminate()
            console.warn(importResult.error)
            RuntimeNotifier.notify({message: "Import failed.", icon: "Warning"})
            return Option.None
        }
        const {skeleton, audioIds, resources, warnings} = importResult.value
        await Promise.all(audioIds
            .map(uuid => resources.fromUUID(uuid))
            .map(resource => sampleService.importFile({uuid: resource.uuid, name: resource.name, arrayBuffer: resource.buffer})))
        dialog.terminate()
        if (warnings.length > 0) {
            const counted = new Map<string, number>()
            warnings.forEach(warning => counted.set(warning, (counted.get(warning) ?? 0) + 1))
            const lines = Array.from(counted, ([warning, count]) => count > 1 ? `${warning} (${count}×)` : warning)
            const more = lines.length > 12 ? `\n… and ${lines.length - 12} more (see console)` : ""
            console.info(lines.join("\n"))
            await RuntimeNotifier.info({headline: "Imported with notes", message: lines.slice(0, 12).join("\n") + more})
        }
        return Option.wrap(skeleton)
    }

    // Matches paths below the selected folder, then the longest matching path end, then a unique file name
    static #fileResolver(folder: ReadonlyArray<File>): ReaperImport.FileResolver {
        const relative = (file: File): string => file.webkitRelativePath.split("/").slice(1).join("/")
        const byPath = new Map(folder.map(file => [relative(file), file]))
        const byName = new Map<string, Array<File>>()
        folder.forEach(file => byName.set(file.name, [...(byName.get(file.name) ?? []), file]))
        return async (path: string): Promise<Option<ReaperImport.AudioFile>> => {
            const normalized = path.replaceAll("\\", "/")
            const named = byName.get(normalized.split("/").at(-1) ?? "") ?? []
            const file = byPath.get(normalized)
                ?? named.filter(candidate => normalized.endsWith(`/${relative(candidate)}`))
                    .sort((fileA, fileB) => relative(fileB).length - relative(fileA).length).at(0)
                ?? (named.length === 1 ? named[0] : undefined)
            if (!isDefined(file)) {return Option.None}
            const buffer = await file.arrayBuffer()
            const duration = await ReaperImport.wavDuration(buffer).match({
                some: seconds => Promise.resolve(Option.wrap(seconds)),
                none: async () => {
                    const decoded = await Promises.tryCatch(new OfflineAudioContext(1, 1, 44100).decodeAudioData(buffer.slice(0)))
                    return decoded.status === "resolved" ? Option.wrap(decoded.value.duration) : Option.None
                }
            })
            return duration.map(durationInSeconds => ({buffer, durationInSeconds}))
        }
    }

    static #openFolder(): Promise<ReadonlyArray<File>> {
        return new Promise(resolve => {
            const input = document.createElement("input")
            input.type = "file"
            input.webkitdirectory = true
            input.classList.add("hidden")
            input.addEventListener("change", () => {
                resolve(Array.from(input.files ?? []))
                input.remove()
            })
            input.addEventListener("cancel", () => {
                resolve([])
                input.remove()
            })
            document.body.appendChild(input)
            input.click()
        })
    }
}
