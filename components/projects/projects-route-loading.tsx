"use client";

import { usePathname } from "next/navigation";

import { ContentColumn, PageShell } from "@/components/cockpit";
import {
  ProjectsSkeleton,
  ProjectWorkspaceSkeleton,
} from "@/components/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

const entryRoutes = {
  new: { title: "New project", back: true, width: "compact", body: "h-96" },
  proposal: {
    title: "New proposal budget",
    back: true,
    description: true,
    width: "focused",
    body: "h-96",
  },
  import: {
    title: "Import from a document",
    description: true,
    width: "focused",
    body: "h-56",
  },
  review: { title: "Review import", back: true, width: "reading", body: "h-96" },
  plan: {
    title: "Plan a project with AI",
    description: true,
    width: "compact",
    body: "h-36",
    column: "max-w-xl",
  },
  draft: {
    title: "Plan with AI",
    width: "full",
    body: "h-[calc(100dvh-14rem)]",
    column: "ml-0 max-w-2xl",
  },
} as const;

function ProjectEntryLoading({ entry }: { entry: keyof typeof entryRoutes }) {
  const route = entryRoutes[entry];
  return (
    <PageShell role="status" aria-busy="true" aria-label="Loading page">
      <div aria-hidden="true">
        {"back" in route ? <Skeleton className="mb-2 h-5 w-16" /> : null}
        <h1 className="font-heading text-3xl font-semibold tracking-tight">
          {route.title}
        </h1>
        {"description" in route ? (
          <Skeleton className="mt-1 h-5 w-full max-w-md" />
        ) : null}
      </div>
      <ContentColumn
        width={route.width}
        className={"column" in route ? route.column : undefined}
        aria-hidden="true"
      >
        <div className="space-y-4 rounded-xl border bg-card p-4">
          <Skeleton className="h-5 w-40" />
          <Skeleton className={route.body} />
        </div>
      </ContentColumn>
    </PageShell>
  );
}

export function ProjectsRouteLoading() {
  const pathname = usePathname();
  const [, , section, child] = pathname.split("/");
  if (!section) return <ProjectsSkeleton />;
  if (section === "new") return <ProjectEntryLoading entry={child ? "proposal" : "new"} />;
  if (section === "import") return <ProjectEntryLoading entry={child ? "review" : "import"} />;
  if (section === "plan") return <ProjectEntryLoading entry={child ? "draft" : "plan"} />;
  if (section === "resolve") {
    return (
      <div role="status" aria-busy="true" className="text-sm text-muted-foreground">
        Opening project…
      </div>
    );
  }
  return <ProjectWorkspaceSkeleton slug={section} />;
}
