// @vitest-environment happy-dom

import "@/test/ui-sdk-dom";
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ProjectSettingsDialog } from "./project-settings-dialog";
import { ProjectTitleProvider } from "./project-title-context";

const mocks = vi.hoisted(() => ({
  reopen: vi.fn(),
  updateStatus: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("@/lib/projects/actions", () => ({
  reopenProject: mocks.reopen,
  updateProjectStatus: mocks.updateStatus,
}));
vi.mock("@/lib/schedule/actions", () => ({ updateProjectSchedule: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("sonner", () => ({ toast: { error: mocks.error, success: mocks.success } }));

const props = {
  projectId: "example-project",
  projectSlug: "example-project",
  projectTitle: "Example project",
  status: "completed",
  defaultOpen: true,
  kind: "book",
  printFundingStatus: "not_assessed",
  videoProductionMode: null,
  sourceLanguage: null,
  targetLanguage: null,
  targetLanguageTitle: null,
  startDate: null,
  estimatedDurationMonths: null,
  defaultDurationMonths: 6,
  dueDate: null,
  completeByDate: null,
  taskCount: 0,
  phaseCount: 0,
  memberCount: 0,
  fileCount: 0,
} satisfies ComponentProps<typeof ProjectSettingsDialog>;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const render = (status: ComponentProps<typeof ProjectSettingsDialog>["status"]) =>
  act(() => root.render(
    <ProjectTitleProvider initialTitle={props.projectTitle}>
      <ProjectSettingsDialog {...props} status={status} />
    </ProjectTitleProvider>
  ));
const settings = () => container.querySelector('[role="dialog"]');
const reopenButton = () => Array.from(settings()?.querySelectorAll("button") ?? [])
  .find((button) => button.textContent === "Reopen project");
const badgeText = () => settings()?.querySelector('[data-slot="badge"]')?.textContent;

it("shows Active while reopening and restores Completed if the save fails", async () => {
  const request = Promise.withResolvers<{ error?: string }>();
  mocks.reopen.mockReturnValueOnce(request.promise).mockResolvedValueOnce({});
  await render("completed");

  expect(badgeText()).toBe("Completed");
  expect(reopenButton()).toBeDefined();
  await act(() => reopenButton()?.click());
  expect(badgeText()).toBe("Active");
  expect(reopenButton()?.getAttribute("aria-disabled")).toBe("true");
  await act(() => reopenButton()?.click());
  expect(mocks.reopen).toHaveBeenCalledExactlyOnceWith(props.projectId);

  await act(() => request.resolve({ error: "Couldn't save the project." }));
  expect(badgeText()).toBe("Completed");
  expect(reopenButton()?.getAttribute("aria-disabled")).not.toBe("true");
  expect(mocks.error).toHaveBeenCalledWith("Couldn't save the project.");

  await act(() => reopenButton()?.click());
  expect(reopenButton()).toBeUndefined();
  expect(settings()?.querySelector<HTMLSelectElement>("#project-status")?.value).toBe("active");
  expect(mocks.success).toHaveBeenCalledWith("Project reopened");
  expect(mocks.refresh).toHaveBeenCalledOnce();
  expect(mocks.updateStatus).not.toHaveBeenCalled();
});

it("keeps cancelled projects out of the reopen path", async () => {
  await render("cancelled");
  expect(settings()).not.toBeNull();
  expect(reopenButton()).toBeUndefined();
  expect(settings()?.querySelector("#project-status")).toBeNull();
});
