import { expect, expectNoHorizontalOverflow, test } from "./fixtures";

test("the assistant keeps a file and draft when upload fails, and allows removal", async ({ page }) => {
  await page.goto("/assistant");
  const choose = page.getByRole("button", { name: "Attach file" });
  const picker = page.waitForEvent("filechooser");
  await choose.click();
  await (await picker).setFiles({ name: "License.txt", mimeType: "text/plain", buffer: Buffer.from("Draft") });
  const input = page.getByPlaceholder("What should I do with this file?");
  await input.fill("Summarize the terms");
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/files/presign", async route => {
    expect(route.request().postDataJSON()).toMatchObject({ assistant: true, fileName: "License.txt" });
    await wait;
    await route.fulfill({ status: 413, json: { error: "Storage is full." } });
  });
  const send = page.getByRole("button", { name: "Send", exact: true });
  await send.click();
  try {
    await expect(page.getByText("Uploading file…")).toBeVisible();
    await expect(send).toBeDisabled();
    await expectNoHorizontalOverflow(page);
  } finally {
    release();
  }
  await expect(input).toHaveValue("Summarize the terms");
  await expect(send).toBeEnabled();
  await expect(page.getByText("License.txt", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Remove attachment" }).click();
  await expect(choose).toBeVisible();
  await expect(page.getByPlaceholder(/Ask your assistant/)).toHaveValue("Summarize the terms");
});
