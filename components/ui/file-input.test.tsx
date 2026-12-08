// @vitest-environment happy-dom
import "@/test/ui-sdk-dom";
import { createAgent } from "@ui-sdk/react/agent";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { Button } from "./button";
import { FileInput, FileInputDropzone, FileInputTrigger } from "./file-input";

const agent = createAgent();

it("exposes the upload picker by name and queues each new selection", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const queue = vi.fn();
  try {
    await act(() => root.render(
      <FileInput multiple value={[]} aria-label="Page attachments" onValueChange={(_, details) => queue(details.added)}>
        <FileInputDropzone>
          <FileInputTrigger render={<Button />}>Add files</FileInputTrigger>
        </FileInputDropzone>
      </FileInput>
    ));
    const entries = agent.snapshot().filter(entry => !entry.offPage && entry.component !== "more");
    expect(entries.every(entry => Boolean(entry.label))).toBe(true);
    expect(entries.some(entry => entry.label === "Page attachments")).toBe(true);
    // UI SDK 0.1.0-beta.17 lists `open` for a File Input but refuses it as an
    // item action, so this checks the name and the selection, not the picker.
    const file = new File(["notes"], "notes.txt", { type: "text/plain" });
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, "files", { configurable: true, get: () => [file] });
    await act(() => input.dispatchEvent(new Event("change", { bubbles: true })));
    expect(queue).toHaveBeenCalledExactlyOnceWith([file]);
  } finally {
    await act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
