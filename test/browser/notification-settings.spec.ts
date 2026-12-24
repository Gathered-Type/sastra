import { expect, test } from "./fixtures";

test("leaving the digest time by choosing another frequency saves both edits", async ({ page }) => {
  await page.goto("/settings/notifications");
  const time = page.getByLabel("Weekday digest time");
  const daily = page.getByText("Daily digest", { exact: true });
  const bundled = page.getByRole("radio", { name: /^Bundled/ });
  await daily.click();
  await expect(time).toBeEditable();
  const next = (await time.inputValue()) === "11:36" ? "09:15" : "11:36";
  await time.focus();
  await time.fill(next);

  // The click blurs the time field before the radio receives its click.
  await page.getByText("Bundled", { exact: true }).click();
  await expect(time).toBeHidden();
  await expect(page.locator('[data-slot="card"]').filter({ hasText: "Notification email" }).getByRole("status")).toHaveText("Saved");
  await page.reload();
  await expect(bundled).toBeChecked();
  await daily.click();
  await expect(time).toHaveValue(next);
  await expect(time).toBeEditable();
  await page.getByText("Bundled", { exact: true }).click();
  await expect(time).toBeHidden();
  await expect(page.locator('[data-slot="card"]').filter({ hasText: "Notification email" }).getByRole("status")).toHaveText("Saved");
});

test("profile edits save locally to the section and survive reload", async ({ page }) => {
  await page.goto("/settings/profile");
  const form = page.getByRole("form", { name: "Profile details" });
  const name = form.getByLabel("Name", { exact: true });
  const original = await name.inputValue();
  await expect(form.getByRole("status")).toHaveText("Saves automatically");
  await name.fill(original + " Test");
  await name.blur();
  await expect(form.getByRole("status")).toHaveText("Saved");
  await page.reload();
  await expect(name).toHaveValue(original + " Test");
  await name.fill(original);
  await expect(form.getByRole("status")).toHaveText("Saved");
});

test("a push preference saves independently of the email schedule", async ({ page }) => {
  await page.goto("/settings/notifications");
  const push = page.locator('[data-slot="card"]').filter({ hasText: "Correspondence review suggestions" });
  const checkbox = push.getByRole("checkbox", { name: /Correspondence review suggestions/ });
  const initial = await checkbox.isChecked();
  await checkbox.click();
  await expect(push.getByRole("status")).toHaveText("Saved");
  await page.reload();
  await expect(checkbox).toBeChecked({ checked: !initial });
  await checkbox.click();
  await expect(push.getByRole("status")).toHaveText("Saved");
});
