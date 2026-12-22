import { apiError } from "../../errors";

export function POST() {
  // Deny all upload grants until server-side staff permissions are available.
  return apiError({ code: "FORBIDDEN" });
}
