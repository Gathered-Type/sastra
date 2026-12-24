import { expect, expectNoHorizontalOverflow, test } from "./fixtures";

test("project search opens a task and says when nothing matches", async ({ page, fixtures }) => {
  await page.goto(`/projects/${fixtures.projectSlug}`);
  await page.getByRole("button", { name: "Search project" }).click();
  const search = page.getByRole("dialog");
  const field = search.getByRole("combobox");
  await expect(field).toBeFocused();
  // Something to do is listed before typing.
  await expect(search.getByText("To do in this project")).toBeVisible();
  await expect(search.getByText("Type to search this project.")).toBeHidden();

  await field.fill("no such record");
  await expect(search.getByText("matches “no such record”")).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await field.fill("task 14");
  await expect(search.getByRole("option", { name: /Browser test task 14/ })).toBeVisible();
  await expect(search.getByText("Nothing in")).toBeHidden();
  await field.press("Enter");
  await expect(page.getByRole("dialog", { name: "Task details" }).getByLabel("Title", { exact: true })).toHaveValue("Browser test task 14");
});
