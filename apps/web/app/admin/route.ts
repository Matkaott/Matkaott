import { staffAction } from "../api/v1/admin/staff";

export function GET(request: Request) {
  if (request.headers.get("accept")?.includes("text/html")) {
    return Response.redirect(new URL("/admin/workspace", request.url), 307);
  }
  return staffAction(request, "audit.read", "admin.open");
}
