import { z } from "zod";
import { paidThrough } from "../../commerce";
import { apiError } from "../../errors";
import { authorize } from "../staff";

const statuses = z.enum(["Paid", "Complimentary", "Inactive", "Suspended"]).optional();
const reason = z.string().trim().min(3).max(180);
const common = { accountId: z.uuid(), reason };
const change = z.discriminatedUnion("action", [
  z.strictObject({
    ...common,
    action: z.literal("edit"),
    name: z.string().trim().min(1).max(80),
  }),
  z.strictObject({ ...common, action: z.enum(["suspend", "reactivate"]) }),
  z.strictObject({
    ...common,
    action: z.literal("revoke"),
    deviceId: z.uuid(),
  }),
  z.strictObject({
    ...common,
    action: z.enum(["grant", "extend"]),
    days: z.int().min(1).max(365),
    requestKey: z.uuid(),
  }),
]);
const permission = {
  edit: "edit",
  suspend: "suspend",
  reactivate: "suspend",
  revoke: "sessions",
  grant: "grant",
  extend: "extend",
};
const denied = () => apiError({ code: "FORBIDDEN" });
const unavailable = () => apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });

export async function GET(request: Request) {
  try {
    return await search(request);
  } catch {
    return unavailable();
  }
}

export async function POST(request: Request) {
  try {
    return await update(request);
  } catch {
    return unavailable();
  }
}

async function search(request: Request) {
  const auth = await authorize(request, "subscriber.read", "subscriber.search");
  if (auth instanceof Response) return auth;
  const params = new URL(request.url).searchParams;
  const q = params.get("q")?.trim() ?? "";
  const status = statuses.safeParse(params.get("status") ?? undefined);
  if (q.length > 80 || !status.success) return apiError({ code: "INVALID_REQUEST" });
  const now = new Date();
  // Filtered in the query, so matches beyond the newest 50 accounts are found too.
  const current = { startsAt: { lte: now }, endsAt: { gt: now } };
  const paid = {
    grants: { some: { ...current, reason: "PURCHASE" as const } },
  };
  const byStatus = {
    Paid: paid,
    Complimentary: { grants: { some: current }, NOT: paid },
    Inactive: { grants: { none: current } },
    Suspended: { suspendedAt: { not: null } },
  };
  const rows = await auth.db.account.findMany({
    where: {
      AND: [
        !q
          ? {}
          : z.uuid().safeParse(q).success
            ? { id: q }
            : /^\d{4}$/.test(q)
              ? { phone: { endsWith: q } }
              : { supportName: { contains: q, mode: "insensitive" } },
        status.data ? byStatus[status.data] : {},
      ],
    },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      phone: true,
      supportName: true,
      suspendedAt: true,
      grants: {
        where: { endsAt: { gt: now } },
        orderBy: { startsAt: "asc" },
        select: { startsAt: true, endsAt: true, reason: true },
      },
      subscriptions: { where: { status: "ACTIVE" }, select: { id: true } },
      sessions: auth.permissions.has("subscriber.sessions") && {
        where: { revokedAt: null, expiresAt: { gt: now } },
        select: { id: true, deviceLabel: true, createdAt: true },
      },
    },
  });
  const items = rows.map((row) => {
    const current = row.grants.find((g) => g.startsAt <= now);
    let through = now;
    for (const g of row.grants) if (g.startsAt <= through && g.endsAt > through) through = g.endsAt;
    return {
      id: row.id,
      name: row.supportName,
      phone: row.phone ? `•••• ${row.phone.slice(-4)}` : "Unlinked",
      suspended: !!row.suspendedAt,
      renewing: row.subscriptions.length > 0,
      devices: row.sessions,
      through: current ? through : null,
      status: !current ? "Inactive" : current.reason === "PURCHASE" ? "Paid" : "Complimentary",
    };
  });
  return Response.json({ items }, { headers: { "Cache-Control": "no-store" } });
}

async function update(request: Request) {
  const parsed = change.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiError({ code: "INVALID_REQUEST" });
  const input = parsed.data;
  const { action, accountId, reason } = input;
  const auth = await authorize(request, `subscriber.${permission[action]}`, `subscriber.${action}`);
  if (auth instanceof Response) return auth;
  if (!auth.permissions.has("subscriber.read")) return denied();
  return auth.db.$transaction(async (tx) => {
    const row = await tx.account.findUnique({ where: { id: accountId } });
    if (!row) return denied();
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${row.phone ?? accountId},0))`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${accountId},2))`;
    const now = new Date();
    const before = await paidThrough(tx, accountId, now);
    let after = before;
    const audit = {
      actorStaffId: auth.staffId,
      action: `subscriber.${action}`,
      resourceType: "account",
      resourceId: accountId,
      reason,
    };
    async function conflict(message: string) {
      await tx.staffAuditRecord.create({
        data: { ...audit, outcome: "DENIED", metadata: { message } },
      });
      return Response.json({ message }, { status: 409 });
    }
    if (input.action === "edit") {
      await tx.account.update({
        where: { id: accountId },
        data: { supportName: input.name },
      });
    } else if (input.action === "revoke") {
      const removed = await tx.deviceSession.updateMany({
        where: { id: input.deviceId, accountId, revokedAt: null },
        data: { revokedAt: now },
      });
      if (!removed.count) return conflict("Device is no longer active.");
    } else if (input.action === "grant" || input.action === "extend") {
      const sourceKey = `support:${accountId}:${input.requestKey}`;
      const prior = await tx.accessGrant.findUnique({ where: { sourceKey } });
      if (prior) return Response.json({ through: prior.endsAt });
      if ((input.action === "extend") !== !!before)
        return conflict("Access changed. Refresh and review the account.");
      if (
        (await tx.subscription.findFirst({
          where: { accountId, status: "ACTIVE" },
        })) ||
        (await tx.order.findFirst({ where: { accountId, status: "PENDING" } }))
      )
        return conflict("Resolve renewal or pending payment first.");
      const startsAt = before ?? now;
      after = new Date(startsAt.getTime() + input.days * 86400000);
      await tx.accessGrant.create({
        data: {
          accountId,
          startsAt,
          endsAt: after,
          reason: "MANUAL",
          sourceKey,
        },
      });
    } else {
      await tx.account.update({
        where: { id: accountId },
        data: { suspendedAt: action === "suspend" ? now : null },
      });
      if (action === "suspend")
        await tx.deviceSession.updateMany({
          where: { accountId, revokedAt: null },
          data: { revokedAt: now },
        });
    }
    await tx.staffAuditRecord.create({
      data: {
        ...audit,
        outcome: "SUCCESS",
        metadata: {
          before: before?.toISOString() ?? null,
          after: after?.toISOString() ?? null,
          deviceId: input.action === "revoke" ? input.deviceId : null,
        },
      },
    });
    return Response.json({ through: after });
  });
}
