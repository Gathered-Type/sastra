import { randomUUID } from "node:crypto";

import { expect, expectNoHorizontalOverflow, test, usefulWorkMeasures } from "./fixtures";

test.describe("navigation", () => {
  // Protects RouteScrollManager: a normal link starts at the top of the new
  // screen, and Back returns to where the person was reading.
  test("a link starts at the top and Back restores the previous position", async ({ page, fixtures }) => {
    await page.goto("/dashboard");
    const link = page.locator(`main a[href="/projects/${fixtures.projectSlug}"]`).first();
    await expect(link).toBeVisible();
    await link.scrollIntoViewIfNeeded();
    const before = await page.evaluate(() => window.scrollY);
    expect(before).toBeGreaterThan(100);

    await link.click();
    await expect(page).toHaveURL(new RegExp(`/projects/${fixtures.projectSlug}$`));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

    await page.goBack();
    await expect(page).toHaveURL(/\/dashboard$/);
    // What matters to the reader: the place they left is on screen again.
    await expect(page.locator(`main a[href="/projects/${fixtures.projectSlug}"]`).first()).toBeInViewport();
    await expect
      .poll(async () => Math.abs((await page.evaluate(() => window.scrollY)) - before))
      .toBeLessThan(60);
  });

  test("core pages never scroll sideways", async ({ page, fixtures }) => {
    for (const path of [
      "/dashboard",
      "/projects",
      `/projects/${fixtures.projectSlug}`,
      `/chat/${fixtures.generalChannelId}`,
    ]) {
      await page.goto(path);
      if (path.startsWith("/chat/")) {
        // Check the settled conversation layout, after its fixed mobile frame
        // removes itself from normal flow and the app hides the top bar.
        await expect.poll(async () => (await usefulWorkMeasures(page))["chat-composer-ready"]).toBeGreaterThan(0);
      }
      await expect(page.locator("main").first()).toBeVisible();
      await expectNoHorizontalOverflow(page);
    }
  });

  test("guided project creation confirms the save even while the project page is loading", async ({ page }) => {
    const suffix = randomUUID().slice(0, 8);
    const title = `New translation ${suffix}`;
    const projectPath = `/projects/new-translation-${suffix}`;
    let releaseSave!: () => void;
    const saveGate = new Promise<void>((resolve) => { releaseSave = resolve; });
    let releaseProjectPage!: () => void;
    const projectPageGate = new Promise<void>((resolve) => { releaseProjectPage = resolve; });
    let rejectSave = true;
    await page.route((url) => url.pathname === "/projects/new", async (route) => {
      if (route.request().method() === "POST" && route.request().postData()?.includes(title)) {
        if (rejectSave) return route.fulfill({ status: 503, body: "Unavailable" });
        await saveGate;
      }
      await route.continue();
    });
    await page.route((url) => url.pathname === projectPath, async (route) => {
      await projectPageGate;
      await route.continue();
    });

    await page.goto("/projects/new");
    const useGuidedSetup = page.getByRole("button", { name: "Use guided setup" });
    const titleField = page.getByLabel("What is this project called?");
    const nextStep = page.getByRole("button", { name: "Continue" });
    await expect(async () => {
      if (await useGuidedSetup.isVisible()) await useGuidedSetup.click();
      // Retry if the input was visible before the wizard could handle change events.
      await titleField.fill("", { timeout: 1_000 });
      await titleField.fill(title);
      await expect(nextStep).toBeEnabled({ timeout: 1_000 });
    }).toPass({ timeout: 15_000 });
    await nextStep.click();
    await nextStep.click();
    // Simulate a partially entered date without depending on the browser's date picker.
    await page.getByLabel("Start date (optional)").evaluate((input: HTMLInputElement) => {
      input.setCustomValidity("Finish entering the date");
    });
    await nextStep.click();

    const create = page.getByRole("button", { name: "Create project" });
    await create.click();
    await expect(page.getByRole("alert").filter({ hasText: "Could not create the project" })).toBeVisible();
    await expect(page.getByText(title, { exact: true })).toBeVisible();

    rejectSave = false;
    await create.click();
    await expect(page.getByRole("button", { name: "Working…" })).toBeDisabled();
    releaseSave();

    const openProject = page.getByRole("link", { name: "Open project" });
    await expect(openProject).toBeVisible();
    await expect(openProject).toHaveAttribute("href", `${projectPath}?created=1`);
    await expect(create).toHaveCount(0);
    releaseProjectPage();

    await expect(page).toHaveURL(new RegExp(`${projectPath}\\?created=1$`));
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
  });
});
