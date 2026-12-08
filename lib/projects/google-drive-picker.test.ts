import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  saveVerification: vi.fn(),
  consumeVerification: vi.fn(),
  session: vi.fn(),
  requireProject: vi.fn(),
  update: vi.fn(),
  set: vi.fn(),
  revalidate: vi.fn(),
}));

vi.mock("@/lib/auth/auth", () => ({ auth: { $context: Promise.resolve({ internalAdapter: {
  createVerificationValue: mocks.saveVerification,
  consumeVerificationValue: mocks.consumeVerification,
} }) } }));
vi.mock("@/lib/auth/guards", () => ({ getSession: mocks.session }));
vi.mock("@/lib/auth/project-access", () => ({ requireProjectCapability: mocks.requireProject }));
vi.mock("@/lib/db", () => ({ db: { update: mocks.update } }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));

import { beginGoogleDriveFolderPicker, completeGoogleDriveFolderPicker, isProjectDrivePickerCallback } from "./google-drive-picker";

const projectId = "11111111-1111-4111-8111-111111111111";
const appOrigin = "https://sastra.example";
const folderMimeType = "application/vnd.google-apps.folder";
const fetchGoogle = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("GOOGLE_CLIENT_ID", "test-client");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "test-secret");
  vi.stubEnv("BETTER_AUTH_URL", appOrigin);
  vi.stubEnv("BETTER_AUTH_SECRET", "test-state-secret");
  vi.stubGlobal("fetch", fetchGoogle);
  mocks.session.mockResolvedValue({ session: { id: "session-a" } });
  mocks.update.mockReturnValue({ set: mocks.set });
  mocks.set.mockReturnValue({ where: () => ({ returning: async () => [{ slug: "working-project" }] }) });

  const pending = new Map<string, { value: string; expiresAt: Date }>();
  mocks.saveVerification.mockImplementation(({ identifier, value, expiresAt }) => {
    pending.set(identifier, { value, expiresAt });
  });
  mocks.consumeVerification.mockImplementation((identifier: string) => {
    const record = pending.get(identifier);
    pending.delete(identifier);
    return record;
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function openPicker(result: Record<string, string> = { code: "google-code", picked_file_ids: "folder-id" }) {
  const picker = new URL(await beginGoogleDriveFolderPicker(projectId, "working-project", "session-a"));
  const callback = new URL(picker.searchParams.get("redirect_uri")!);
  callback.search = new URLSearchParams({ ...result, state: picker.searchParams.get("state")! }).toString();
  return { picker, callback };
}

it("opens Google's folder picker and saves a validated shared-drive folder after the return", async () => {
  const { picker, callback } = await openPicker();
  expect(picker.origin + picker.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
  expect(Object.fromEntries(picker.searchParams)).toMatchObject({
    redirect_uri: `${appOrigin}/api/auth/callback/google`,
    scope: "https://www.googleapis.com/auth/drive.file",
    trigger_onepick: "true",
    allow_folder_selection: "true",
    mimetypes: folderMimeType,
    code_challenge_method: "S256",
  });
  expect(picker.searchParams.has("client_secret")).toBe(false);
  expect(isProjectDrivePickerCallback(callback)).toBe(true);
  expect(isProjectDrivePickerCallback(new URL(`${appOrigin}/api/auth/callback/google?state=login-state`))).toBe(false);

  fetchGoogle.mockResolvedValueOnce(Response.json({ access_token: "test-access-token" }));
  fetchGoogle.mockResolvedValueOnce(Response.json({
    id: "folder-id", name: "Working files", mimeType: folderMimeType, trashed: false, resourceKey: "0-sharing-key",
  }));

  const response = await completeGoogleDriveFolderPicker(callback);
  const [tokenUrl, tokenRequest] = fetchGoogle.mock.calls[0];
  const verifier = (tokenRequest?.body as URLSearchParams).get("code_verifier")!;
  expect(tokenUrl).toBe("https://oauth2.googleapis.com/token");
  expect(createHash("sha256").update(verifier).digest("base64url")).toBe(picker.searchParams.get("code_challenge"));
  const [metadataUrl, metadataRequest] = fetchGoogle.mock.calls[1];
  expect(String(metadataUrl)).toMatch(/^https:\/\/www\.googleapis\.com\/drive\/v3\/files\/folder-id\?supportsAllDrives=true/);
  expect(metadataRequest?.headers).toEqual({ Authorization: "Bearer test-access-token" });
  expect(mocks.requireProject).toHaveBeenCalledWith(projectId);
  expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({
    driveFolderId: "folder-id",
    driveFolderName: "Working files",
    driveFolderUrl: "https://drive.google.com/drive/folders/folder-id?resourcekey=0-sharing-key",
  }));
  expect(mocks.revalidate).toHaveBeenCalledWith("/projects/working-project");
  expect(response.status).toBe(303);
  expect(response.headers.get("location")).toBe("/projects/working-project?driveFolder=linked#resources");

  expect((await completeGoogleDriveFolderPicker(callback)).status).toBe(400);
  expect(mocks.update).toHaveBeenCalledOnce();
});

it("rejects a return from a different Sastra session without consuming the original selection", async () => {
  const { callback } = await openPicker({ error: "access_denied" });
  mocks.session.mockResolvedValueOnce({ session: { id: "session-b" } });
  expect((await completeGoogleDriveFolderPicker(callback)).status).toBe(400);

  const canceled = await completeGoogleDriveFolderPicker(callback);
  expect(canceled.headers.get("location")).toBe("/projects/working-project?driveFolder=canceled#resources");
  expect(fetchGoogle).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
});

it("leaves the existing folder alone when Drive returns a file", async () => {
  const { callback } = await openPicker();
  fetchGoogle.mockResolvedValueOnce(Response.json({ access_token: "test-access-token" }));
  fetchGoogle.mockResolvedValueOnce(Response.json({
    id: "folder-id", name: "A PDF file", mimeType: "application/pdf", trashed: false,
  }));

  const response = await completeGoogleDriveFolderPicker(callback);
  expect(response.headers.get("location")).toBe("/projects/working-project?driveFolder=failed#resources");
  expect(mocks.update).not.toHaveBeenCalled();
});

it("rechecks project permission before saving after Google's network calls", async () => {
  const { callback } = await openPicker();
  mocks.requireProject.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("Permission removed"));
  fetchGoogle.mockResolvedValueOnce(Response.json({ access_token: "test-access-token" }));
  fetchGoogle.mockResolvedValueOnce(Response.json({ id: "folder-id", name: "Working files", mimeType: folderMimeType }));

  const response = await completeGoogleDriveFolderPicker(callback);
  expect(response.headers.get("location")).toBe("/projects/working-project?driveFolder=failed#resources");
  expect(mocks.update).not.toHaveBeenCalled();
});
