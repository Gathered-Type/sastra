import { expect, expectNoHorizontalOverflow, test } from "./fixtures";

test("shipping reviewed on Print reaches the selected quantity in Budget", async ({ page, fixtures }) => {
  const project = `/projects/${fixtures.projectSlug}`;
  // During streaming, a hidden copy of the panel can exist alongside the active page.
  const panel = page.locator("#print-budget-estimate:visible");
  await page.goto(`${project}/print`);
  await expect(panel.getByText("Estimated freight", { exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "Shipping details" }).click();
  // Browsers share one book. Change the amount each time so a stale budget cannot pass.
  const volume = panel.getByLabel("Known packed volume");
  const nextVolume = (await volume.inputValue()) === "1" ? "2" : "1";
  await volume.fill(nextVolume);
  await panel.getByLabel("Office handling fee").fill("25");
  // $945 printing, $210 per cubic meter and $25 handling.
  const expected = nextVolume === "1" ? "$1,180.00" : "$1,390.00";
  await expect(panel.getByText(expected, { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await panel.getByRole("button", { name: "Use shipping in budget" }).click();
  await expect(panel.getByText("Shipping saved in budget")).toBeVisible();

  await page.goto(`${project}/budget`);
  await expect(panel.getByText("Shipping saved in budget")).toBeVisible();
  await expect(panel.getByText(expected, { exact: true })).toBeVisible();

  // A saved shipping line must advance the guide. Revisiting it should only draft a request.
  await page.getByRole("button", { name: "Project guide", exact: true }).click();
  const guide = page.getByRole("dialog", { name: "What do you want to do?" });
  await guide.getByRole("button", { name: /Plan printing and delivery/ }).click();
  const printing = page.getByRole("dialog", { name: "Plan printing and delivery" });
  await expect(printing.getByRole("heading", { name: "Review the print run" })).toBeVisible();
  await printing.getByRole("button", { name: "Back", exact: true }).click();
  await expect(printing.getByRole("heading", { name: "Check shipping" })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await printing.getByRole("button", { name: "Help me do it" }).click();
  await expect(page.getByPlaceholder(/Ask your assistant/)).toHaveValue(/Show the shipping estimate/);
});
