import type { MapData } from "../shared/types";
import { decodeGmap, encodeGmap } from "./gmap";

const DB_NAME = "gmap_storage";
const STORE_NAME = "maps";
const LAST_KEY = "last_map";

export async function saveMapToFile(map: MapData): Promise<void> {
  const picker = (window as any).showSaveFilePicker as ((options?: any) => Promise<any>) | undefined;
  if (!picker) {
    throw new Error("File System Access API íåäîñòóïåí");
  }
  const handle = await picker({
    suggestedName: `map_${map.size}.gmap`,
    types: [
      {
        description: "Game map",
        accept: { "application/octet-stream": [".gmap"] }
      }
    ]
  });
  const writable = await handle.createWritable();
  const data = await encodeGmap(map);
  await writable.write(data);
  await writable.close();
}

export async function loadMapFromFile(): Promise<MapData> {
  const picker = (window as any).showOpenFilePicker as ((options?: any) => Promise<any[]>) | undefined;
  if (!picker) {
    throw new Error("File System Access API íåäîñòóïåí");
  }
  const [handle] = await picker({
    multiple: false,
    types: [
      {
        description: "Game map",
        accept: { "application/octet-stream": [".gmap"] }
      }
    ]
  });
  const file = await handle.getFile();
  const buffer = await file.arrayBuffer();
  return decodeGmap(buffer);
}

export async function saveLastMap(map: MapData): Promise<void> {
  const data = await encodeGmap(map);
  const db = await openDb();
  await requestToPromise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error as Error);
    const store = tx.objectStore(STORE_NAME);
    store.put(data, LAST_KEY);
  });
}

export async function loadLastMap(): Promise<MapData | null> {
  const db = await openDb();
  const result = await requestToPromise<Uint8Array | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    tx.onerror = () => reject(tx.error as Error);
    const store = tx.objectStore(STORE_NAME);
    const request = store.get(LAST_KEY);
    request.onsuccess = () => resolve(request.result as Uint8Array | undefined);
  });
  if (!result) return null;
  const buffer = result.buffer.slice(result.byteOffset, result.byteOffset + result.byteLength) as ArrayBuffer;
  return decodeGmap(buffer);
}

async function openDb(): Promise<IDBDatabase> {
  return requestToPromise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error as Error);
  });
}

function requestToPromise<T>(
  executor: (resolve: (value: T) => void, reject: (reason: Error) => void) => void
): Promise<T> {
  return new Promise((resolve, reject) => {
    executor(resolve, reject);
  });
}
