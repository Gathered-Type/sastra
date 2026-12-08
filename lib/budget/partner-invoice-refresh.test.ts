import fs from "node:fs";
import ts from "@typescript/typescript6";
import { beforeEach, expect, it, vi } from "vitest";

// Exercise directory-to-project refresh orchestration; invoice immutability and
// replacement-file races are covered by invoice-regeneration.test.ts.
const source = fs.readFileSync("lib/budget/actions.ts", "utf8");
const block = source.slice(source.indexOf("export async function refreshPartnerInvoices("), source.indexOf("export async function generateMouInvoice("));
const compiled = ts.transpileModule(block.replaceAll("export async", "async"), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
let guard: ReturnType<typeof vi.fn>;
let select: ReturnType<typeof vi.fn>;
let generate: ReturnType<typeof vi.fn>;
let refresh: (id: string) => Promise<{ invoiceRefreshError?: string }>;

beforeEach(() => {
  guard = vi.fn().mockResolvedValue({ user: { id: "manager" } });
  generate = vi.fn().mockResolvedValue({});
  const rows = [[{ name: "Funding partner" }], [{ projectId: "first" }, { projectId: "first" }, { projectId: "second" }],
    [{ paymentId: "first-payment" }], [{ paymentId: "second-payment" }]];
  select = vi.fn(() => {
    const values = rows.shift() ?? [];
    const q = { from: () => q, innerJoin: () => q, leftJoin: () => q, where: () => q, limit: async () => values,
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(values).then(resolve) };
    return q;
  });
  const deps: Record<string, unknown> = { requireRole: guard, db: { select }, generateMouInvoice: generate,
    revalidate: vi.fn(), sql: vi.fn() };
  for (const name of ["partners", "invoices", "projectBudgetSettings", "mouPayments"]) deps[name] = {};
  for (const name of ["eq", "and", "or", "isNull", "isNotNull"]) deps[name] = vi.fn();
  refresh = new Function(...Object.keys(deps), compiled + "\nreturn refreshPartnerInvoices;")(...Object.values(deps));
});

it("refreshes each affected project once and continues after another project's PDF fails", async () => {
  generate.mockResolvedValueOnce({ error: "Upload unavailable" }).mockResolvedValueOnce({});
  expect((await refresh("partner")).invoiceRefreshError).toContain("Partner saved");
  expect(generate.mock.calls).toEqual([
    ["first-payment", { regenerate: true }], ["second-payment", { regenerate: true }],
  ]);
});

it("requires manager permission before reading or replacing directory-linked invoices", async () => {
  guard.mockRejectedValue(new Error("Forbidden"));
  await expect(refresh("partner")).rejects.toThrow("Forbidden");
  expect(select).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
});
