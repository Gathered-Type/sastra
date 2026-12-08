import { expect, it } from "vitest";
import { describeInvoiceWork } from "./invoice-description";
it("describes the signing milestone and both source works without repeating the amount", () => {
 const text = describeInvoiceWork({trigger:"on_signing",agreement:"Memorandum of Understanding",works:["Annotated translations of eight coastal maps","Three recorded map-reading lessons"],fallback:"$4,375.14 upon signing"});
 expect(text).toContain("Signing installment under Memorandum of Understanding.");
 expect(text).toContain("- Annotated translations of eight coastal maps");
 expect(text).toContain("- Three recorded map-reading lessons");
 expect(text).not.toContain("$4,375.14");
});
it("keeps completion terms distinct and removes duplicate titles", () => {
 expect(describeInvoiceWork({trigger:"on_completion",agreement:"MoU",works:["Videos","Videos"]})).toBe("Completion and delivery installment under MoU.\n\nCovered work:\n- Videos");
});
it("preserves a custom trigger description", () => {
 expect(describeInvoiceWork({trigger:"custom",agreement:"MoU",works:["Articles"],fallback:"Release of the first eight lessons"})).toContain("Release of the first eight lessons");
});
