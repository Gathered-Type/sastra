import { afterEach, expect, it, vi } from "vitest";
import { MAX_FILE_BYTES } from "@/lib/files/upload-rules";
import { readUpload, suppliedFile } from "./upload-input";

afterEach(() => vi.unstubAllGlobals());
const attachment = (url: string) => suppliedFile.parse({
  project: "sample", requestKey: "example-file", fileName: "Cover.tif",
  file: { file_id: "example-file", download_url: url },
});
const url = "https://files.oaiusercontent.com/example";

it("accepts native file references without retaining temporary URLs or trusting third-party destinations", async () => {
  const fetcher = vi.fn(async () => new Response("example"));
  vi.stubGlobal("fetch", fetcher);
  await expect(readUpload(attachment("https://files.oaiusercontent.com.example.test/file"))).rejects.toThrow();
  expect(fetcher).not.toHaveBeenCalled();
  const { metadata } = await readUpload(attachment(url));
  expect(fetcher).toHaveBeenCalledWith(new URL(url), expect.objectContaining({ redirect: "error", credentials: "omit" }));
  expect(metadata).toMatchObject({ name: "Cover.tif", mime: "image/tiff", size: 7 });
  expect(JSON.stringify(metadata)).not.toContain(url);
});

it("rejects a streamed attachment over the workspace limit even without a length header", async () => {
  const chunk = new Uint8Array(1024 * 1024);
  let sent = 0;
  const stream = new ReadableStream({
    pull(controller) {
      if (sent > MAX_FILE_BYTES) return controller.close();
      controller.enqueue(chunk);
      sent += chunk.length;
    },
  });
  vi.stubGlobal("fetch", async () => new Response(stream));
  await expect(readUpload(attachment(url))).rejects.toThrow("50 MB");
});
