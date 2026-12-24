import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";

import { getSession } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { projects } from "@/lib/db/schema";
import { searchProject } from "@/lib/project-search/queries";
import { PROJECT_SEARCH_VIEWS } from "@/lib/project-search/search";

export const dynamic = "force-dynamic";

/** Read-only search inside one project. A route, so a newer search can cancel it. */
export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const session = await getSession();
  if (!session?.user.isActive) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { slug } = await params;
  const search = new URL(request.url).searchParams;
  const query = search.get("q") ?? "";
  const view = PROJECT_SEARCH_VIEWS.find((item) => item === (search.get("view") ?? "all"));
  if (!view || query.length > 500) return NextResponse.json({ error: "Check the search and try again." }, { status: 400 });

  const [project] = await db.select({ id: projects.id, slug: projects.slug }).from(projects)
    .where(eq(projects.slug, slug)).limit(1);
  if (!project) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const groups = await searchProject({ project, viewer: session.user, query, view });
  return NextResponse.json({ groups }, { headers: { "Cache-Control": "private, no-store" } });
}
