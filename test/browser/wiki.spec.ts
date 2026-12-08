import { expect, expectNoHorizontalOverflow, test } from "./fixtures";

test("wiki typing, private previews, upload retry, and publishing preserve the draft", async ({ page, fixtures }, info) => {
  const wiki = fixtures.wiki[info.project.name];
  await page.route(`**/api/wiki/media/${wiki.videoId}/video-token`, route => route.fulfill({ json: {
    videoUrl: "/__test-video.mp4", posterUrl: "/icons/icon-192.png", captionUrl: null, spokenLanguage: "en",
  } }));
  await page.route("**/__test-video.mp4", route => route.fulfill({ status: 204 }));
  let failUpload = true;
  await page.route("**/api/wiki/media/file/upload", async route => {
    const body = route.request().postDataJSON();
    if (failUpload) return route.fulfill({ status: 503, json: { error: "Upload temporarily unavailable" } });
    return route.fulfill({ json: body.action === "start" ? {
      mediaId: wiki.fileId, uploadUrl: new URL("/__test-upload", page.url()).href,
    } : { ok: true } });
  });
  await page.route("**/__test-upload", route => route.fulfill({ status: 200 }));
  if (info.project.name === "chromium-desktop") await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`${wiki.path}/edit`);
  if (info.project.name === "chromium-desktop") {
    const addPage = page.getByRole("button", { name: "Add page to Browser tutorials" });
    const before = await addPage.boundingBox();
    await addPage.hover();
    expect(await addPage.boundingBox()).toEqual(before);
  }
  const videoButton = page.getByRole("button", { name: "Upload private video" });
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await videoButton.click();
    const dialog = page.getByRole("dialog", { name: "Upload a private video" });
    await expect(dialog).toBeVisible();
    const bounds = (await dialog.boundingBox())!;
    expect(bounds.y).toBeGreaterThanOrEqual(0);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(page.viewportSize()!.height);
    await dialog.getByRole("button", { name: "Keep editing" }).click();
    await expect(videoButton).toBeFocused();
  }
  const content = page.getByRole("textbox", { name: "Page content" });
  await expect(content.locator("video")).toHaveAttribute("poster", "/icons/icon-192.png");
  await content.locator("h2").click();
  await content.locator("h2").evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
  });
  await page.keyboard.press("Backspace");
  await page.keyboard.type("A working editor");
  await expect(content.locator("h2")).toHaveText("A working editor");
  await expect(page.getByText(/^Draft saved/)).toBeVisible();
  await page.reload();
  await expect(content.locator("h2")).toHaveText("A working editor");

  const drop = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["private notes"], "notes.txt", { type: "text/plain" }));
    return transfer;
  });
  await content.dispatchEvent("drop", { dataTransfer: drop });
  const retry = page.getByRole("button", { name: "Retry upload" });
  await expect(retry).toBeVisible();
  await expect(content.locator("h2")).toHaveText("A working editor");
  failUpload = false;
  await retry.click();
  await expect(content.getByRole("link", { name: "notes.txt" })).toBeVisible();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${wiki.path}$`));
  await expect(page.getByRole("link", { name: "Edit page", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "A working editor" })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});
