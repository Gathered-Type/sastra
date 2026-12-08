import { renderToReadableStream, renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { GuidanceProvider, useGuidedElement } from "@/components/guidance/guidance-provider";
import { StepList } from "@/components/guidance/step-list";
import {
  NavigationBadgesProvider,
  useNavigationBadges,
} from "@/components/navigation-badges-provider";

function Probe() {
  const counts = useNavigationBadges();
  const tip = useGuidedElement("dashboard-tip");
  return (
    <p>
      page-ready chat={counts.chat} due={counts.dueTasks} tip={String(tip.show)}
    </p>
  );
}

describe("streamed shell state", () => {
  // Protects the first paint: the page must render while coaching and badge
  // data are still loading, and unknown data must not look like real values.
  it("renders the page immediately, with no badge counts and no coaching, until the snapshots arrive", async () => {
    const never = new Promise<never>(() => {});
    const stream = await renderToReadableStream(
      <main>
        <NavigationBadgesProvider snapshot={never}>
          <GuidanceProvider enabled snapshot={never}>
            <Probe />
          </GuidanceProvider>
        </NavigationBadgesProvider>
      </main>
    );
    const html = new TextDecoder()
      .decode((await stream.getReader().read()).value)
      .replaceAll("<!-- -->", "");
    expect(html).toContain("page-ready");
    expect(html).toContain("chat=0");
    expect(html).toContain("due=0");
    expect(html).toContain("tip=false");
  });

  it("renders an inline guide's known visibility before the shell guidance snapshot settles", () => {
    const never = new Promise<never>(() => {});
    const guide = { steps: [], doneCount: 0, total: 0, allDone: true, next: null };
    const html = renderToString(
      <GuidanceProvider enabled snapshot={never}>
        <StepList
          guidanceKey="print-whats-next"
          title="Printing steps"
          doneMessage="All printing steps are done."
          guide={guide}
          initialDismissed={false}
        />
        <StepList
          guidanceKey="budget-whats-next"
          title="Budget steps"
          doneMessage="All budget steps are done."
          guide={guide}
          initialDismissed
        />
      </GuidanceProvider>
    );
    expect(html).toContain("Printing steps");
    expect(html).toContain("Show steps");
    expect(html).not.toContain("Budget steps");
  });
});
