import "server-only";
import type { authorize } from "../staff";

type Staff = Exclude<Awaited<ReturnType<typeof authorize>>, Response>;

const day = 86400000;

// Each block is present only when the account may see the records behind it.
export async function overview(db: Staff["db"], permissions: Set<string>) {
  const { maxJobAttempts } = await import("@matka/database");
  const { missingRequirements } = await import("@matka/database/title");
  const now = new Date();
  const since = new Date(now.getTime() - 30 * day);
  const soon = new Date(now.getTime() + 30 * day);
  const when = <T>(permission: string, load: () => Promise<T>) =>
    permissions.has(permission) ? load() : Promise.resolve(undefined);
  const current = { startsAt: { lte: now }, endsAt: { gt: now } };

  const [accounts, money, catalogue, stuckJobs, homepage, activity] = await Promise.all([
    when("subscriber.read", async () => {
      const [paid, complimentary] = await Promise.all([
        db.account.count({
          where: {
            suspendedAt: null,
            grants: { some: { ...current, reason: "PURCHASE" } },
          },
        }),
        db.account.count({
          where: {
            suspendedAt: null,
            grants: { some: current },
            NOT: { grants: { some: { ...current, reason: "PURCHASE" } } },
          },
        }),
      ]);
      return { paid, complimentary };
    }),
    when("commerce.read", async () => {
      const [orders, refunds, failed, pending] = await Promise.all([
        db.order.aggregate({
          where: { paidAt: { gte: since } },
          _sum: { amountMinor: true },
          _count: true,
        }),
        db.refund.aggregate({
          where: { createdAt: { gte: since } },
          _sum: { amountMinor: true },
        }),
        db.order.count({
          where: { status: "FAILED", createdAt: { gte: since } },
        }),
        db.order.count({
          where: { status: "PENDING", createdAt: { gte: since } },
        }),
      ]);
      return {
        netMinor: (orders._sum.amountMinor ?? 0) - (refunds._sum.amountMinor ?? 0),
        refundedMinor: refunds._sum.amountMinor ?? 0,
        orders: orders._count,
        failed,
        pending,
      };
    }),
    when("catalogue.read", async () => {
      const [states, drafts, videos, releases, rights] = await Promise.all([
        db.title.groupBy({ by: ["state"], _count: true }),
        db.title.findMany({
          where: { state: "DRAFT" },
          orderBy: { updatedAt: "desc" },
          take: 6,
          select: { id: true, name: true },
        }),
        db.playableAsset.count({
          where: {
            state: { in: ["PENDING", "UPLOADING", "PROCESSING", "FAILED"] },
          },
        }),
        db.title.findMany({
          where: { state: "SCHEDULED" },
          orderBy: { publishAt: "asc" },
          take: 6,
          select: { id: true, name: true, publishAt: true },
        }),
        db.titleRight.findMany({
          where: {
            territory: "IN",
            endsAt: { gt: now, lte: soon },
            title: { state: "PUBLISHED" },
          },
          orderBy: { endsAt: "asc" },
          take: 6,
          select: {
            endsAt: true,
            title: { select: { id: true, name: true } },
          },
        }),
      ]);
      return {
        states: Object.fromEntries(states.map((row) => [row.state, row._count])),
        // One after another, to leave connections free for other requests.
        drafts: await drafts.reduce<Promise<Array<(typeof drafts)[number] & { missing: string[] }>>>(
          async (done, draft) => [
            ...(await done),
            { ...draft, missing: await missingRequirements(db, draft.id, now) },
          ],
          Promise.resolve([]),
        ),
        videos,
        releases,
        rightsEnding: rights.map(({ endsAt, title }) => ({
          ...title,
          endsAt,
        })),
      };
    }),
    when("publish.write", () =>
      db.job.count({
        where: { completedAt: null, attempts: { gte: maxJobAttempts } },
      }),
    ),
    when("homepage.edit", () =>
      db.homeVersion.findFirst({
        orderBy: { revision: "desc" },
        select: { revision: true, scheduledAt: true, publishedAt: true },
      }),
    ),
    when("audit.read", () =>
      db.staffAuditRecord.findMany({
        orderBy: { createdAt: "desc" },
        take: 8,
        select: {
          id: true,
          action: true,
          outcome: true,
          createdAt: true,
          actor: { select: { displayName: true } },
        },
      }),
    ),
  ]);

  return {
    generatedAt: now,
    accounts,
    money,
    catalogue,
    stuckJobs,
    homepage:
      homepage?.scheduledAt && !homepage.publishedAt && homepage.scheduledAt > now
        ? { revision: homepage.revision, scheduledAt: homepage.scheduledAt }
        : undefined,
    activity: activity?.map(({ actor, ...entry }) => ({
      ...entry,
      actor: actor?.displayName ?? "System",
    })),
  };
}
