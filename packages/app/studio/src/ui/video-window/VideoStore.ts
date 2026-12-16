// Video per project, kept in the browser (IndexedDB), not in the project file and not on the server
const Database = "basalt-video"
const Store = "videos"

export type StoredVideo = { name: string, blob: Blob }

const open = (): Promise<IDBDatabase> => new Promise((resolve, reject) => {
    const request = indexedDB.open(Database, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(Store)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
})

const run = async <T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest): Promise<T> => {
    const database = await open()
    try {
        return await new Promise<T>((resolve, reject) => {
            const request = action(database.transaction(Store, mode).objectStore(Store))
            request.onsuccess = () => resolve(request.result as T)
            request.onerror = () => reject(request.error)
        })
    } finally {
        database.close()
    }
}

export namespace VideoStore {
    export const load = (key: string): Promise<StoredVideo | undefined> => run("readonly", store => store.get(key))
    export const save = (key: string, video: StoredVideo): Promise<unknown> => run("readwrite", store => store.put(video, key))
    export const remove = (key: string): Promise<unknown> => run("readwrite", store => store.delete(key))
}
