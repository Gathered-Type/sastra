import { expect, expectNoHorizontalOverflow, test } from "./fixtures";

test("project shortcuts open the right budget, proposal and printing steps", async ({ page }, info) => {
  const project = `/projects/walkthrough-${info.project.name}`;
  const funding = page.locator("#project-funding:visible");
  const next = { name: "Continue", exact: true };
  const canvas = page.locator("[data-app-canvas]:visible").first();
  await page.goto("/projects");
  const width = await canvas.evaluate(node => node.clientWidth);
  await page.goto(project);
  await expect.poll(() => canvas.evaluate(node => node.clientWidth)).toBe(width);
  await expect(funding.getByRole("link", { name: /proposal/i })).toHaveCount(0);
  await funding.getByRole("link", { name: "Get printer quote" }).click();
  const printing = page.locator("#print-budget-estimate:visible");
  await expect(printing.getByLabel("Estimated target-language pages")).toBeInViewport();
  await expect.poll(() => canvas.evaluate(node => node.clientWidth)).toBe(width);
  await printing.getByLabel("Estimated target-language pages").fill("145");
  await printing.getByRole("button", next).click();
  await printing.getByLabel("Binding", { exact: true }).fill("Paperback");
  await printing.getByRole("button", next).click();
  await expect(printing.getByText("Paperback", { exact: true })).toBeVisible();
  await expect(printing.getByRole("button", { name: "Prepare email for review" })).toBeEnabled();
  await expectNoHorizontalOverflow(page);
  await printing.getByRole("button", { name: "Cancel" }).click();

  await page.goto(project);
  await funding.getByRole("link", { name: "Create budget" }).click();
  const setup = page.locator("#budget-setup:visible");
  await expect(setup.getByLabel("Word count", { exact: true })).toBeInViewport();
  await setup.getByLabel("Word count", { exact: true }).fill("10000");
  await setup.getByRole("button", next).click();
  await setup.getByLabel("Rate for Translation", { exact: true }).fill("0.03");
  await setup.getByRole("button", next).click();
  await setup.getByRole("button", next).click();
  await setup.getByRole("button", { name: "Create budget" }).click();
  await expect(page.locator("#update-budget:visible")).toBeVisible();

  await page.goto(project);
  await funding.getByRole("link", { name: "Update budget" }).click();
  const edit = page.getByRole("dialog", { name: "Update budget" });
  await edit.getByRole("button", { name: /Translation/ }).click();
  await edit.getByRole("button", next).click();
  const price = edit.getByLabel(/Price per word/);
  await price.fill("-1");
  await expect(edit.getByRole("button", next)).toBeDisabled();
  await price.fill("0.0425");
  await edit.getByRole("button", next).click();
  // The budget total can equal the translation cost when other rates are zero.
  const costRow = edit.locator("dl > div").filter({ has: page.getByText("Cost", { exact: true }) });
  await expect(costRow.getByText("$425.00", { exact: true })).toBeVisible();
  await edit.getByRole("button", { name: "Back", exact: true }).click();
  await expect(price).toHaveValue("0.0425");
  await edit.getByRole("button", next).click();
  await edit.getByRole("button", { name: "Save change" }).click();
  await expect(edit).toBeHidden();

  await page.goto(project);
  await funding.getByRole("link", { name: "Create proposal" }).click();
  const proposal = page.getByRole("dialog", { name: "Start a proposal" });
  await proposal.getByRole("button", next).click();
  await expect(proposal.getByText(/\$425.00 left to assign/)).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.keyboard.press("Escape");
  await expect(proposal).toBeHidden();
  await expect(page.getByRole("tab", { name: /Partners & proposals/ })).toHaveAttribute("aria-selected", "true");
});
