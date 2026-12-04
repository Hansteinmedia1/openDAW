// Keeps rooms on disk so that they outlive their participants (self-hosted installations).
// YPERSISTENCE=<folder> turns it on; YPERSISTENCE_PREFIX (default "basalt-") limits it to rooms with that name prefix.
// <folder>/<room>.yjs holds the current state, <folder>/versions/<room>/<time>.yjs one snapshot per session.
import fs from "fs"
import path from "path"
import * as Y from "yjs"

const SNAPSHOTS = 30
const WRITE_DELAY_MS = 2000

export const createPersistence = (folder, prefix = "basalt-") => {
    fs.mkdirSync(folder, {recursive: true})
    const accepts = name => name.startsWith(prefix) && /^[a-z0-9-]{8,80}$/.test(name)
    const fileOf = name => path.join(folder, `${name}.yjs`)
    const timers = new Map()
    const write = (name, doc) => {
        const temporary = `${fileOf(name)}.${process.pid}.tmp`
        fs.writeFileSync(temporary, Y.encodeStateAsUpdate(doc))
        fs.renameSync(temporary, fileOf(name))
    }
    return {
        provider: null,
        bindState: (name, doc) => {
            if (!accepts(name)) {return}
            if (fs.existsSync(fileOf(name))) {
                Y.applyUpdate(doc, fs.readFileSync(fileOf(name)))
                console.log(`Room '${name}' restored from disk`)
            }
            doc.on("update", () => {
                if (timers.has(name)) {return}
                timers.set(name, setTimeout(() => {
                    timers.delete(name)
                    try {write(name, doc)} catch (error) {console.error(`Could not store room '${name}':`, error)}
                }, WRITE_DELAY_MS))
            })
        },
        // called when the last participant has left: store, and keep a snapshot of this session
        writeState: async (name, doc) => {
            if (!accepts(name)) {return}
            clearTimeout(timers.get(name))
            timers.delete(name)
            write(name, doc)
            const versions = path.join(folder, "versions", name)
            fs.mkdirSync(versions, {recursive: true})
            fs.copyFileSync(fileOf(name), path.join(versions, `${new Date().toISOString().replace(/[:.]/g, "-")}.yjs`))
            const all = fs.readdirSync(versions).sort()
            all.slice(0, Math.max(0, all.length - SNAPSHOTS)).forEach(old => fs.rmSync(path.join(versions, old)))
            console.log(`Room '${name}' stored`)
        }
    }
}
