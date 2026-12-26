/**
 * Offline cache for the projector.
 *
 * The signed storage links expire and Wi-Fi can drop during the quiz. Once the
 * projector has joined, every presentation PDF is fetched once and kept as a
 * Blob in IndexedDB. After that the beamer can keep showing the file without a
 * network connection.
 */
const DB_NAME = 'klj-quiz-v17-assets';
const STORE = 'files';
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  const created = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB is niet beschikbaar.')); return; }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB openen mislukt.'));
  });
  created.catch(() => { dbPromise = null; });
  dbPromise = created;
  return created;
}

export async function getAssetBlob(key: string): Promise<Blob | undefined> {
  try {
    const db = await openDb();
    return await new Promise<Blob | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result instanceof Blob ? req.result : undefined);
      req.onerror = () => reject(req.error ?? new Error('Blob lezen mislukt.'));
    });
  } catch {
    return undefined;
  }
}

export async function putAssetBlob(key: string, blob: Blob): Promise<void> {
  if (!blob.size) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(blob, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Blob opslaan mislukt.'));
      tx.onabort = () => reject(tx.error ?? new Error('Blob opslaan afgebroken.'));
    });
  } catch {
    /* Offline cache is best-effort; the online path still works. */
  }
}

/** Download an asset once and keep it for later, even without Wi-Fi. */
export async function preloadAsset(key: string, url: string): Promise<boolean> {
  if (await getAssetBlob(key)) return true;
  try {
    const response = await fetch(url, { cache: 'force-cache' });
    if (!response.ok) return false;
    const blob = await response.blob();
    if (!blob.size) return false;
    await putAssetBlob(key, blob);
    // putAssetBlob deliberately handles quota/permission failures; verify the
    // actual persistent copy before reporting that this file is offline-ready.
    return Boolean(await getAssetBlob(key));
  } catch {
    return false;
  }
}

const objectUrls = new Map<string, string>();

/** A stable object URL for a cached asset, or null when it was never preloaded. */
export async function cachedObjectUrl(key: string): Promise<string | null> {
  const existing = objectUrls.get(key);
  if (existing) return existing;
  const blob = await getAssetBlob(key);
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  objectUrls.set(key, url);
  return url;
}
