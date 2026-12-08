import "server-only";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { calculatePKCECodeChallenge, randomPKCECodeVerifier, randomState } from "openid-client";
import { z } from "zod";

import { auth } from "@/lib/auth/auth";
import { getSession } from "@/lib/auth/guards";
import { requireProjectCapability } from "@/lib/auth/project-access";
import { openSecret, sealSecret } from "@/lib/crypto/secret-box";
import { db } from "@/lib/db";
import { projects } from "@/lib/db/schema";

const CALLBACK_PATH = "/api/auth/callback/google";
const STATE_PREFIX = "sastra-project-drive.";
const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const FOLDER_MIME = "application/vnd.google-apps.folder";
const REQUEST_TIMEOUT_MS = 12_000;
const folderIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/);
const flowSchema = z.object({ projectId: z.uuid(), slug: z.string(), verifier: z.string() });
const tokenSchema = z.object({ access_token: z.string().min(1) });
const folderSchema = z.object({
  id: folderIdSchema,
  name: z.string().trim().min(1).max(500),
  mimeType: z.literal(FOLDER_MIME),
  trashed: z.literal(false).optional(),
  resourceKey: z.string().max(500).optional(),
});

function config() {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: secret, BETTER_AUTH_URL: baseUrl } = process.env;
  if (!clientId || !secret || !baseUrl) return null;
  return { clientId, secret, redirectUri: new URL(CALLBACK_PATH, baseUrl).href };
}

export function isProjectDrivePickerConfigured() {
  return config() !== null;
}

function verificationId(state: string, sessionId: string) {
  const hash = createHash("sha256").update(`${sessionId}:${state}`).digest("hex");
  return `project-drive-picker:${hash}`;
}

/** Open Google's top-level Drive Picker using the registered Google OAuth callback. */
export async function beginGoogleDriveFolderPicker(projectId: string, slug: string, sessionId: string) {
  const google = config();
  if (!google) throw new Error("Google Drive is not set up for this workspace.");

  const state = `${STATE_PREFIX}${randomState()}`;
  const verifier = randomPKCECodeVerifier();
  const { internalAdapter } = await auth.$context;
  await internalAdapter.createVerificationValue({
    identifier: verificationId(state, sessionId),
    value: sealSecret(JSON.stringify({ projectId, slug, verifier })),
    expiresAt: new Date(Date.now() + 10 * 60_000),
  });

  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: google.clientId,
    redirect_uri: google.redirectUri,
    response_type: "code",
    scope: DRIVE_FILE_SCOPE,
    prompt: "consent select_account",
    state,
    code_challenge: await calculatePKCECodeChallenge(verifier),
    code_challenge_method: "S256",
    trigger_onepick: "true",
    allow_folder_selection: "true",
    mimetypes: FOLDER_MIME,
  }).toString();
  return url.href;
}

export function isProjectDrivePickerCallback(url: URL) {
  return url.pathname === CALLBACK_PATH && url.searchParams.get("state")?.startsWith(STATE_PREFIX) === true;
}

function callbackResponse(location: string) {
  return new Response(null, {
    status: 303,
    headers: { Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}

async function fetchSelectedFolder(code: string, verifier: string, id: string) {
  const google = config();
  if (!google) throw new Error("Google Drive is not configured.");
  const exchange = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      code,
      code_verifier: verifier,
      client_id: google.clientId,
      client_secret: google.secret,
      redirect_uri: google.redirectUri,
      grant_type: "authorization_code",
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!exchange.ok) throw new Error("Google Drive authorization failed.");
  const { access_token: accessToken } = tokenSchema.parse(await exchange.json());

  const request = new URL(`https://www.googleapis.com/drive/v3/files/${id}`);
  request.search = new URLSearchParams({ supportsAllDrives: "true", fields: "id,name,mimeType,trashed,resourceKey" }).toString();
  const file = await fetch(request, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!file.ok) throw new Error("Google Drive folder could not be read.");
  const folder = folderSchema.parse(await file.json());
  if (folder.id !== id) throw new Error("Google Drive returned a different folder.");

  const url = new URL(`https://drive.google.com/drive/folders/${id}`);
  if (folder.resourceKey) url.searchParams.set("resourcekey", folder.resourceKey);
  return { folderId: id, name: folder.name, url: url.href };
}

export async function completeGoogleDriveFolderPicker(url: URL) {
  const session = await getSession();
  if (!session) return callbackResponse("/login");

  const state = url.searchParams.get("state") ?? "";
  const { internalAdapter } = await auth.$context;
  const record = await internalAdapter.consumeVerificationValue(verificationId(state, session.session.id));
  if (!record || record.expiresAt <= new Date()) {
    return new Response("This folder selection expired. Open your project and choose Link Drive folder again.", {
      status: 400,
      headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    });
  }

  const { projectId, slug, verifier } = flowSchema.parse(JSON.parse(openSecret(record.value)));
  const returnTo = (projectSlug: string, result: "linked" | "canceled" | "failed") =>
    callbackResponse(`/projects/${encodeURIComponent(projectSlug)}?driveFolder=${result}#resources`);
  const error = url.searchParams.get("error");
  if (error === "access_denied") return returnTo(slug, "canceled");

  const code = url.searchParams.get("code");
  const selected = folderIdSchema.safeParse(url.searchParams.get("picked_file_ids"));
  if (error || !code || !selected.success) return returnTo(slug, "failed");

  try {
    await requireProjectCapability(projectId);
    const folder = await fetchSelectedFolder(code, verifier, selected.data);
    await requireProjectCapability(projectId);
    const [project] = await db.update(projects).set({
      driveFolderId: folder.folderId,
      driveFolderName: folder.name,
      driveFolderUrl: folder.url,
      updatedAt: new Date(),
    }).where(eq(projects.id, projectId)).returning({ slug: projects.slug });
    if (!project) return returnTo(slug, "failed");
    revalidatePath("/projects");
    revalidatePath(`/projects/${project.slug}`);
    return returnTo(project.slug, "linked");
  } catch {
    return returnTo(slug, "failed");
  }
}
