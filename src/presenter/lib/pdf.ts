/**
 * PDF loading with pdf.js. The library and worker are loaded on demand so the
 * normal host/projector screen does not pay the PDF.js download cost up front.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { cachedObjectUrl } from './assetCache';

let pdfJsPromise: Promise<typeof import('pdfjs-dist')> | undefined;
async function getPdfJs() {
  if (!pdfJsPromise) {
    pdfJsPromise = Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]).then(([pdfjs, worker]) => {
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      return pdfjs;
    }).catch((error: unknown) => {
      pdfJsPromise = undefined;
      throw error;
    });
  }
  return pdfJsPromise;
}

const docCache = new Map<string, Promise<PDFDocumentProxy>>();

/** cacheKey = a stable id (asset id). The url may change (signed links expire). */
export function loadPdf(cacheKey: string, url: string): Promise<PDFDocumentProxy> {
  const hit = docCache.get(cacheKey);
  if (hit) return hit;
  const task = (async () => {
    const pdfjs = await getPdfJs();
    // Prefer the preloaded Blob so the beamer keeps working without Wi-Fi.
    const localUrl = await cachedObjectUrl(cacheKey);
    if (localUrl) {
      try {
        return await pdfjs.getDocument({ url: localUrl, disableRange: true, disableStream: true }).promise;
      } catch {
        // A corrupt or outdated cached copy must not block the live file.
      }
    }
    return pdfjs.getDocument({ url, disableRange: true, disableStream: true }).promise;
  })();
  docCache.set(cacheKey, task);
  task.catch(() => { if (docCache.get(cacheKey) === task) docCache.delete(cacheKey); });
  // Keep memory bounded on long quiz evenings.
  if (docCache.size > 8) {
    const oldest = docCache.keys().next().value;
    if (oldest !== undefined && oldest !== cacheKey) {
      const old = docCache.get(oldest);
      docCache.delete(oldest);
      void old?.then((document) => document.destroy()).catch(() => undefined);
    }
  }
  return task;
}

export async function getPdfPageCount(cacheKey: string, url: string): Promise<number> {
  const document = await loadPdf(cacheKey, url);
  return document.numPages;
}

export function forgetPdf(cacheKey: string) { docCache.delete(cacheKey); }
