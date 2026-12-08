import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ session: vi.fn(), origin: vi.fn(), limit: vi.fn(), insert: vi.fn(), values: vi.fn(), update: vi.fn(), set: vi.fn(), where: vi.fn(), head: vi.fn(), put: vi.fn(), remove: vi.fn(), space: vi.fn(), access: vi.fn(), record: vi.fn(), get: vi.fn() }));
vi.mock("@/lib/auth/guards", () => ({ getSession: mocks.session }));
vi.mock("@/lib/security/request-origin", () => ({ hasTrustedRequestOrigin: mocks.origin }));
vi.mock("@/lib/hosted/storage-usage", () => ({ assertStorageAvailable: mocks.space }));
vi.mock("@/lib/db", () => ({ db: {
  select: () => ({ from: () => ({ where: () => ({ limit: mocks.limit }) }) }),
  insert: mocks.insert, update: mocks.update,
} }));
vi.mock("@/lib/r2", () => ({ presignPut: mocks.put, headObject: mocks.head, deleteObject: mocks.remove, presignGet: mocks.get }));
vi.mock("@/lib/wiki/queries", () => ({ mayAccessWikiMedia: mocks.access, getWikiMediaRecord: mocks.record }));
import { POST } from "../../app/api/wiki/media/file/upload/route";
import { GET } from "../../app/api/wiki/media/[id]/download/route";

const id = "00000000-0000-4000-8000-000000000001";
const request = (body: object) => new Request("http://localhost/api/wiki/media/file/upload", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue({ user: { id: "manager", isActive: true, role: "manager" } });
  mocks.origin.mockReturnValue(true);
  mocks.space.mockResolvedValue({ ok: true });
  mocks.put.mockResolvedValue("https://storage.example/upload");
  mocks.insert.mockReturnValue({ values: mocks.values });
  mocks.update.mockReturnValue({ set: mocks.set }); mocks.set.mockReturnValue({ where: mocks.where });
  mocks.remove.mockResolvedValue(undefined);
});

it("requires an active editor and a trusted origin before accepting files", async () => {
  const body = { action: "start", pageId: id, fileName: "guide.pdf", contentType: "application/pdf", sizeBytes: 12 };
  mocks.session.mockResolvedValueOnce({ user: { id: "member", isActive: true, role: "member" } });
  expect((await POST(request(body))).status).toBe(403);
  mocks.origin.mockReturnValueOnce(false);
  expect((await POST(request(body))).status).toBe(403);
  mocks.session.mockResolvedValueOnce(null);
  expect((await POST(request(body))).status).toBe(401);
  expect(mocks.insert).not.toHaveBeenCalled();
  expect(mocks.put).not.toHaveBeenCalled();
});

it("creates a private pending upload and enforces the existing file limits", async () => {
  const body = { action: "start", pageId: id, fileName: "guide.pdf", contentType: "application/pdf", sizeBytes: 12 };
  mocks.limit.mockResolvedValueOnce([{ id }]);
  expect((await POST(request(body))).status).toBe(200);
  expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ pageId: id, kind: "file", createdBy: "manager", orphanedAt: expect.any(Date) }));
  expect((await POST(request({ ...body, fileName: "bad.exe", contentType: "application/x-msdownload" }))).status).toBe(400);
  expect((await POST(request({ ...body, sizeBytes: 51 * 1024 * 1024 }))).status).toBe(400);
  expect(mocks.put).toHaveBeenCalledOnce();
});

it("refuses another uploader's completion and deletes a size-mismatched object", async () => {
  mocks.limit.mockResolvedValueOnce([]);
  expect((await POST(request({ action: "complete", mediaId: id }))).status).toBe(404);
  expect(mocks.head).not.toHaveBeenCalled();
  mocks.limit.mockResolvedValueOnce([{ id, pageId: id, r2Key: "wiki/files/test", mimeType: "application/pdf", sizeBytes: 12 }]).mockResolvedValueOnce([{ id }]);
  mocks.head.mockResolvedValue({ size: 100, contentType: "application/pdf" });
  expect((await POST(request({ action: "complete", mediaId: id }))).status).toBe(400);
  expect(mocks.remove).toHaveBeenCalledWith("wiki/files/test");
  expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "failed" }));
});

it("marks a verified attachment ready for inclusion in a draft", async () => {
  mocks.limit.mockResolvedValueOnce([{ id, pageId: id, r2Key: "wiki/files/test", mimeType: "application/pdf", sizeBytes: 12 }]).mockResolvedValueOnce([{ id }]);
  mocks.head.mockResolvedValue({ size: 12, contentType: "application/pdf" });
  expect((await POST(request({ action: "complete", mediaId: id }))).status).toBe(200);
  expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "ready" }));
});

it("requires published-media access and forces downloads to keep files private", async () => {
  mocks.session.mockResolvedValue({ user: { id: "reader", isActive: true, role: "member" } });
  const context = { params: Promise.resolve({ id }) };
  mocks.access.mockResolvedValueOnce(false);
  expect((await GET(new Request("http://localhost/download"), context)).status).toBe(404);
  expect(mocks.get).not.toHaveBeenCalled();
  mocks.access.mockResolvedValue(true);
  mocks.record.mockResolvedValue({ kind: "file", status: "ready", r2Key: "wiki/files/test", originalName: "guide.pdf" });
  mocks.get.mockResolvedValue("https://storage.example/download");
  const response = await GET(new Request("http://localhost/download"), context);
  expect(mocks.access).toHaveBeenLastCalledWith(id, "member");
  expect(mocks.get).toHaveBeenCalledWith("wiki/files/test", "guide.pdf");
  expect(response.status).toBe(307);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
});
