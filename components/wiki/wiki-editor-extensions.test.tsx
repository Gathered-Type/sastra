// @vitest-environment happy-dom
import { afterEach, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { createWikiEditorExtensions } from "./wiki-editor-extensions";

let editor: Editor | undefined;
afterEach(() => { editor?.destroy(); document.body.replaceChildren(); });

// The browser's DOM observer and the editor schema must use the same model
// classes. Two installed ProseMirror models silently reverted every keystroke.
it("accepts native text edits and lets the template heading be deleted", async () => {
  const element = document.createElement("div");
  document.body.append(element);
  editor = new Editor({ element, extensions: createWikiEditorExtensions(), content: { type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Overview" }] }] } });
  const heading = editor.view.dom.querySelector("h2")!;
  heading.textContent = "Updated overview";
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(editor.getText()).toContain("Updated overview");
  editor.commands.selectAll();
  editor.commands.deleteSelection();
  expect(editor.getText()).not.toContain("Overview");
  expect(editor.commands.insertContent("New body text")).toBe(true);
  expect(editor.getText()).toContain("New body text");
});
