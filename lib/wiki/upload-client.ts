import type { WikiContentNode } from "@/lib/db/schema/wiki";
import { uploadContentType, validateUpload } from "@/lib/files/upload-rules";
import { inspectWikiVideo } from "./video-client";
import { MAX_WIKI_VIDEO_BYTES } from "./video";

export type WikiUploadProgress = { status: "processing" | "uploading"; percent: number };

export function wikiUploadError(file: Pick<File, "name" | "type" | "size">): string | null {
  const type = uploadContentType(file);
  if (["image/jpeg", "image/png", "image/webp"].includes(type)) {
    return file.size > 0 && file.size <= 20 * 1024 * 1024 ? null : "Images must be non-empty JPEG, PNG, or WebP files up to 20 MB.";
  }
  if (type === "video/mp4") return file.size > 0 && file.size <= MAX_WIKI_VIDEO_BYTES ? null : "Choose a non-empty MP4 up to 500 MB.";
  return validateUpload(type, file.size);
}

async function post(url: string, body: object, signal?: AbortSignal) {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "The upload could not be completed. Try again.");
  return result;
}

function put(url: string, file: Blob, type: string, signal: AbortSignal | undefined, progress: (percent: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    const abort = () => request.abort();
    const finish = (error?: Error) => {
      signal?.removeEventListener("abort", abort);
      if (error) reject(error); else resolve();
    };
    if (signal?.aborted) { reject(new DOMException("Upload cancelled", "AbortError")); return; }
    signal?.addEventListener("abort", abort, { once: true });
    request.open("PUT", url);
    request.setRequestHeader("Content-Type", type);
    request.upload.onprogress = e => { if (e.lengthComputable) progress(Math.round(e.loaded / e.total * 100)); };
    request.onload = () => finish(request.status >= 200 && request.status < 300 ? undefined : new Error("Upload failed. Try again."));
    request.onerror = () => finish(new Error("Upload failed. Check your connection and try again."));
    request.onabort = () => finish(new DOMException("Upload cancelled", "AbortError"));
    request.send(file);
  });
}

/** The picker, clipboard and external drops all use the same private upload flow. */
export async function uploadWikiFile(file: File, options: {
  pageId: string;
  spokenLanguage: string;
  alt?: string;
  caption?: string;
  signal?: AbortSignal;
  onProgress: (progress: WikiUploadProgress) => void;
}): Promise<WikiContentNode> {
  const { pageId, signal, onProgress } = options;
  const validationError = wikiUploadError(file);
  if (validationError) throw new Error(validationError);
  const type = uploadContentType(file);
  const metadata = { pageId, fileName: file.name, contentType: type, sizeBytes: file.size };
  const uploading = (percent: number) => onProgress({ status: "uploading", percent });
  const processing = () => onProgress({ status: "processing", percent: 100 });
  if (["image/jpeg", "image/png", "image/webp"].includes(type)) {
    const upload = await post("/api/wiki/media/image/presign", metadata, signal);
    await put(upload.uploadUrl, file, type, signal, uploading);
    processing();
    const ready = await post("/api/wiki/media/image/complete", { mediaId: upload.mediaId }, signal);
    return { type: "wikiImage", attrs: { mediaId: upload.mediaId, alt: options.alt ?? "", caption: options.caption ?? "", width: ready.width, height: ready.height } };
  }
  if (type === "video/mp4") {
    onProgress({ status: "processing", percent: 0 });
    const inspection = await inspectWikiVideo(file);
    if (signal?.aborted) throw new DOMException("Upload cancelled", "AbortError");
    const upload = await post("/api/wiki/media/video/upload", {
      ...metadata, durationSeconds: inspection.durationSeconds, width: inspection.width, height: inspection.height,
      posterSizeBytes: inspection.poster.size, spokenLanguage: options.spokenLanguage,
    }, signal);
    await Promise.all([
      put(upload.uploadUrl, file, type, signal, uploading),
      put(upload.posterUploadUrl, inspection.poster, "image/jpeg", signal, () => {}),
    ]);
    processing();
    await post("/api/wiki/media/video/complete", { mediaId: upload.mediaId }, signal);
    return { type: "wikiVideo", attrs: { mediaId: upload.mediaId, caption: options.caption ?? "" } };
  }
  const error = validateUpload(type, file.size);
  if (error) throw new Error(error);
  const upload = await post("/api/wiki/media/file/upload", { action: "start", ...metadata }, signal);
  await put(upload.uploadUrl, file, type, signal, uploading);
  processing();
  await post("/api/wiki/media/file/upload", { action: "complete", mediaId: upload.mediaId }, signal);
  return { type: "wikiFile", attrs: { mediaId: upload.mediaId, name: file.name } };
}
