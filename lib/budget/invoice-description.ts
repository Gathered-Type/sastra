export function describeInvoiceWork(input: { trigger: string; agreement: string | null; works: string[]; fallback?: string | null; lead?: string | null }): string {
  const milestone = input.lead?.trim()
    || (input.trigger === "on_signing" ? "Signing installment" : input.trigger === "on_completion" ? "Completion and delivery installment" : input.fallback?.trim() || "Funding installment");
  const works = [...new Set(input.works.map((work) => work.trim()).filter(Boolean))];
  // Without an MoU there is no agreement to name, so the line stands alone.
  return `${milestone}${input.agreement ? ` under ${input.agreement}` : ""}.${works.length ? `\n\nCovered work:\n${works.map((work) => `- ${work}`).join("\n")}` : ""}`;
}
