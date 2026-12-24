import "server-only";

/** Bounded text for local matching and manager-reviewed examples. */
export async function documentCueText(buffer: Buffer, mimeType: string): Promise<string> {
  return (await documentCue(buffer, mimeType)).text;
}

/** The first pages' text, and how long a PDF is. Null pages: not a readable PDF. */
export async function documentCue(
  buffer: Buffer,
  mimeType: string
): Promise<{ text: string; pages: number | null }> {
  let count: number | null = null;
  try {
    if (mimeType === "application/pdf") {
      const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
      const task = pdfjs.getDocument({ data: new Uint8Array(buffer), useSystemFonts: true });
      try {
        const document = await task.promise;
        count = document.numPages;
        const pages: string[] = [];
        for (let pageNumber = 1; pageNumber <= Math.min(document.numPages, 3); pageNumber++) {
          const page = await document.getPage(pageNumber);
          const content = await page.getTextContent();
          pages.push(content.items.map((item) => "str" in item ? item.str : "").join(" "));
        }
        return { text: pages.join("\n").slice(0, 6000), pages: count };
      } finally {
        await task.destroy();
      }
    }
    if (mimeType.includes("wordprocessingml")) {
      const mammoth = await import("mammoth");
      const { value } = await mammoth.extractRawText({ buffer });
      return { text: value.slice(0, 6000), pages: null };
    }
    if (mimeType.startsWith("text/")) {
      return { text: buffer.toString("utf8", 0, 6000), pages: null };
    }
  } catch {
    // Scanned PDFs and damaged text layers can still be reviewed by the model.
  }
  return { text: "", pages: count };
}
