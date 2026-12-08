/**
 * Upload rules shared by the browser and the server. The browser checks a file
 * when it is chosen, so a file that cannot be stored never starts an upload;
 * the server checks again and is the real boundary.
 */

export const MAX_FILE_BYTES = 50 * 1024 * 1024; // 50 MB

// Adobe's format lists and Apache's MIME tables cover common publishing files.
// These extensions take priority because browsers may report AI as PDF and IDML as ZIP.
const DESIGN_SOURCE_TYPES = new Map(Object.entries({
  ai: "application/postscript",
  ait: "application/postscript",
  eps: "application/postscript",
  indd: "application/x-adobe-indesign",
  indt: "application/x-adobe-indesign",
  indb: "application/x-adobe-indesign",
  indl: "application/x-adobe-indesign",
  inx: "application/x-adobe-indesign-interchange",
  idml: "application/vnd.adobe.indesign-idml-package",
  psd: "image/vnd.adobe.photoshop",
  psb: "image/vnd.adobe.photoshop",
}));

// Common formats and their fallback MIME types, based on MDN's reference.
const EXTENSION_TYPES = new Map(Object.entries({
  // Documents and office files
  pdf: "application/pdf",
  txt: "text/plain",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  md: "text/markdown",
  rtf: "application/rtf",
  ics: "text/calendar",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  odp: "application/vnd.oasis.opendocument.presentation",
  pages: "application/vnd.apple.pages",
  numbers: "application/vnd.apple.numbers",
  key: "application/vnd.apple.keynote",
  epub: "application/epub+zip",
  // Images and fonts
  png: "image/png",
  apng: "image/apng",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  avif: "image/avif",
  bmp: "image/bmp",
  tif: "image/tiff",
  tiff: "image/tiff",
  heic: "image/heic",
  heif: "image/heif",
  otf: "font/otf",
  ttf: "font/ttf",
  woff: "font/woff",
  woff2: "font/woff2",
  // Archives
  zip: "application/zip",
  "7z": "application/x-7z-compressed",
  rar: "application/vnd.rar",
  tar: "application/x-tar",
  gz: "application/gzip",
  tgz: "application/gzip",
  bz2: "application/x-bzip2",
  xz: "application/x-xz",
  // Audio and video
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  weba: "audio/webm",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  aac: "audio/aac",
  flac: "audio/flac",
  aif: "audio/aiff",
  aiff: "audio/aiff",
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
}));

const ALLOWED_MIME = new Set([...DESIGN_SOURCE_TYPES.values(), ...EXTENSION_TYPES.values()]);

function baseType(mime: string): string {
  return mime.split(";", 1)[0]?.trim().toLowerCase() ?? "";
}

export function isAllowedMime(mime: string): boolean {
  return ALLOWED_MIME.has(baseType(mime));
}

export function validateUpload(mime: string, size: number): string | null {
  if (!isAllowedMime(mime)) {
    return "This file type can't be uploaded. Try a different format or put it in a ZIP file.";
  }
  if (size <= 0) return "This file is empty. Choose another file.";
  if (size > MAX_FILE_BYTES) return "This file is over the 50 MB limit. Choose a smaller file.";
  return null;
}

/**
 * Use the browser's allowed type when possible to preserve details such as
 * audio codec parameters. Fall back to the filename for unknown browser types.
 */
export function uploadContentType(file: { name: string; type: string }): string {
  const dot = file.name.lastIndexOf(".");
  const extension = dot < 0 ? "" : file.name.slice(dot + 1).toLowerCase();
  const designType = DESIGN_SOURCE_TYPES.get(extension);
  if (designType) return designType;
  if (file.type && isAllowedMime(file.type)) return file.type;
  return EXTENSION_TYPES.get(extension) ?? (file.type || "application/octet-stream");
}
