import { staffAction } from "../api/v1/admin/staff";

export function GET(request: Request) {
  return staffAction(request, "audit.read", "admin.open");
}
