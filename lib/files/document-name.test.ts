import { expect, it } from "vitest";
import { fileContentDisposition, generatedDocumentFilename } from "./document-name";

it("uses the configured organization name, keeps document identifiers, and falls back when no organization name is set", () => {
  expect(generatedDocumentFilename({ orgName: "Example Ministry", legalName: "Example Foundation Inc." }, "invoice-71023", "pdf"))
    .toBe("Example-Ministry-invoice-71023.pdf");
  expect(generatedDocumentFilename({ orgName: " ", legalName: "Example Foundation" }, "book-partner-quotation", "xlsx"))
    .toBe("Example-Foundation-book-partner-quotation.xlsx");
  expect(generatedDocumentFilename(null, "invoice-71023", "pdf")).toBe("invoice-71023.pdf");
});

// Invalid headers or paths would stop invoice downloads for organizations with non-Latin names.
it("preserves non-Latin names while bounding filesystem names and encoding safe download headers", () => {
  const filename = generatedDocumentFilename({ orgName: `日本語 / \"\r\n${"例".repeat(100)}` }, "invoice-71023", "pdf");
  expect(filename).toContain("日本語");
  expect(filename).toMatch(/-invoice-71023\.pdf$/);
  expect(new TextEncoder().encode(filename).length).toBeLessThan(255);
  expect(filename).not.toMatch(/[\r\n"/\\]/);
  const header = fileContentDisposition(filename, "inline");
  expect(header).not.toMatch(/[^\x20-\x7e]/);
  expect(decodeURIComponent(header.split("filename*=UTF-8''")[1])).toBe(filename);
  expect(fileContentDisposition('example\r\n"/invoice.pdf')).not.toMatch(/[\r\n]/);
});
