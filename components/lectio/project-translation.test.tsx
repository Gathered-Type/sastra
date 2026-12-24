// @vitest-environment happy-dom

import "@/test/ui-sdk-dom";
import { createAgent } from "@ui-sdk/react/agent";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { linkLectioProject, previewLectioProject } from "@/lib/lectio/actions";
import { ProjectTranslation } from "./project-translation";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/lectio/actions", () => ({ previewLectioProject: vi.fn(), linkLectioProject: vi.fn() }));
vi.mock("@/lib/lectio/match-actions", () => ({}));

it("guides the user to unmatched steps, requires a shared stage and retries with edited choices", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const agent = createAgent();
  const button = (name: string) => [...container.querySelectorAll("button")].find(b => b.textContent === name)!;
  const connectButton = () => button("Confirm mapping and connect");
  async function choose(ref: string, value: string) {
    let change!: ReturnType<typeof agent.act>;
    await act(() => { change = agent.act({ steps: [{ ref, action: "setValue", args: [value] }] }); });
    const result = await change;
    expect(result.ok, result.error?.message).toBe(true);
  }
  const project = { id: "remote", name: "Journey", status: "active", sourceLanguage: "es", targetLanguage: "fr" };
  const steps = ["Draft", "Check", "Notes"].map((name, order) => ({ key: name, name, order, type: name, templateKey: null }));
  vi.mocked(previewLectioProject).mockResolvedValue({
    snapshot: { protocol: 1, connectionId: "team", epoch: "one", generation: 1, version: 1,
      project, steps, documents: [], people: [], allRequiredWorkComplete: false },
    handoffPhaseId: null,
    mapping: [{ stepKey: "Draft", phaseId: "first" }, { stepKey: "Notes", phaseId: null }],
  });
  try {
    await act(() => root.render(<ProjectTranslation canManage canConfigure={false} projectKind="book" projectId="local"
      projectName="Journey" sourceLanguage="es" targetLanguage="fr" existingUnits={[]} link={null} reopens={[]}
      initialRemoteProjectId="remote" connections={[{ id: "team", teamName: "Studio" }]}
      phases={[{ id: "first", name: "Translation", templateId: null }, { id: "last", name: "Review", templateId: null }]} />));
    await act(() => button("Review the selected Lectio project").click());
    const message = () => document.getElementById(connectButton().getAttribute("aria-describedby")!)!.textContent;
    expect(connectButton().disabled).toBe(true);
    expect(message()).toContain("Check");
    await act(() => button("Go to step").click());
    expect(document.activeElement).toBe(container.querySelectorAll('[role="combobox"]')[1]);
    await choose("Check", "ignore");
    expect(connectButton().disabled).toBe(false);
    await choose("Draft", "ignore");
    expect(message()).toContain("at least one");
    expect(connectButton().disabled).toBe(true);
    await choose("Draft", "first");
    await choose("Next publishing stage", "last");
    await choose("Check", "last");
    expect(message()).toContain("later publishing stage");
    expect(connectButton().disabled).toBe(true);
    await choose("Next publishing stage", "manual");
    expect(linkLectioProject).not.toHaveBeenCalled();
    let fail!: (value: { error: string }) => void;
    vi.mocked(linkLectioProject).mockImplementationOnce(() => new Promise(resolve => { fail = resolve; }))
      .mockResolvedValueOnce({ linked: true });
    await act(() => connectButton().click());
    expect(button("Connecting workflow…").disabled).toBe(true);
    await act(() => fail({ error: "Retry the connection" }));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("Retry the connection");
    await act(() => connectButton().click());
    expect(linkLectioProject).toHaveBeenLastCalledWith("local", "team", "remote", [
      { stepKey: "Draft", phaseId: "first" }, { stepKey: "Check", phaseId: "last" }, { stepKey: "Notes", phaseId: null },
    ], null, false, []);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  } finally {
    await act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
