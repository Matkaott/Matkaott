import { staffAction } from "../staff";

export function POST(request: Request) {
  return staffAction(request, "media.upload", "admin.upload.request", true);
}
