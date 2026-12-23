import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authorize } from "../staff";
import { cookieDigest } from "../../viewer";
import { apiError } from "../../errors";

const edit = z.strictObject({
  operation: z.enum(["role", "assign", "revoke"]),
  id: z.uuid().optional(),
  name: z.string().trim().min(1).max(70).optional(),
  choices: z.array(z.uuid()).max(100).default([]),
  reason: z.string().trim().min(3).max(200),
});

export async function GET(request: Request) {
  const auth = await authorize(request, "staff.roles.manage", "roles.list");
  if (auth instanceof Response) return auth;
  const { db } = auth;
  const [roles, permissions, staff] = await Promise.all([
    db.staffRole.findMany({
      include: { permissions: { select: { permissionId: true } } },
      orderBy: { name: "asc" },
    }),
    db.staffPermission.findMany({ orderBy: { key: "asc" } }),
    db.staffIdentity.findMany({
      select: {
        id: true,
        displayName: true,
        roleGrants: { select: { roleId: true } },
        permissionGrants: { select: { permissionId: true } },
        sessions: { where: { revokedAt: null, expiresAt: { gt: new Date() } }, select: { id: true } },
      },
    }),
  ]);
  return Response.json(
    { roles, permissions, staff, self: auth.staffId },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  const auth = await authorize(request, "staff.roles.manage", "roles.change");
  if (auth instanceof Response) return auth;
  const input = edit.safeParse(await request.json().catch(() => null));
  if (!input.success || (input.data.operation === "role" ? !input.data.name : !input.data.id))
    return apiError({ code: "INVALID_REQUEST" });
  const { operation, id = randomUUID(), name = "", choices, reason } = input.data;
  const hash = cookieDigest(request, "__Host-matka-staff");
  try {
    await auth.db
      .$executeRaw`SELECT change_staff_access(${hash},${operation},${id}::uuid,${name},${choices}::uuid[],${reason})`;
    return Response.json({ id });
  } catch {
    await auth.db.staffAuditRecord.create({
      data: {
        actorStaffId: auth.staffId,
        action: "roles.change",
        resourceType: "access",
        resourceId: id,
        reason: "Change rejected",
        outcome: "DENIED",
      },
    });
    return apiError({ code: "FORBIDDEN" });
  }
}
