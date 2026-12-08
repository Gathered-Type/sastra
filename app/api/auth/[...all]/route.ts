import { toNextJsHandler } from "better-auth/next-js";

import { auth } from "@/lib/auth/auth";
import { completeGoogleDriveFolderPicker, isProjectDrivePickerCallback } from "@/lib/projects/google-drive-picker";

const handler = toNextJsHandler(auth);
export const POST = handler.POST;

export function GET(request: Request) {
  const url = new URL(request.url);
  // Folder selection uses the registered Google redirect URI with its own state.
  if (isProjectDrivePickerCallback(url)) return completeGoogleDriveFolderPicker(url);
  return handler.GET(request);
}
