import "server-only";
import { publishHomeResponse, type HomeDraft } from "@matka/contracts/v1";
import type { Prisma } from "@matka/database";

type Db = Prisma.TransactionClient;
type Database = typeof import("@matka/database")["db"];

const lockHomepage = (tx: Db) => tx.$executeRaw`SELECT pg_advisory_xact_lock(24010000)`;

async function latest(tx: Db) {
  return tx.homeVersion.findFirstOrThrow({ orderBy: { revision: "desc" } });
}

async function audit(
  tx: Db,
  staffId: string,
  action: string,
  resourceId: string,
  reason: string,
  outcome: "SUCCESS" | "DENIED" = "SUCCESS",
) {
  await tx.staffAuditRecord.create({
    data: {
      actorStaffId: staffId,
      action,
      resourceType: "homepage",
      resourceId,
      reason,
      outcome,
    },
  });
}

export async function saveHome(
  db: Database,
  staffId: string,
  input: HomeDraft,
) {
  return db.$transaction(async (tx) => {
    await lockHomepage(tx);
    const current = await latest(tx);
    if (current.revision !== input.revision) {
      await audit(tx, staffId, "home.save", String(input.revision), "Stale homepage revision", "DENIED");
      return { stale: true as const };
    }
    const saved = await tx.homeVersion.create({
      data: {
        revision: current.revision + 1,
        sections: input.sections,
        scheduledAt: input.scheduledAt,
        authorId: staffId,
      },
    });
    await audit(tx, staffId, "home.save", String(saved.revision), "Saved draft");
    return { stale: false as const, saved };
  });
}

export async function publishHome(db: Database, staffId: string, revision: number) {
  return db.$transaction(async (tx) => {
    await lockHomepage(tx);
    const current = await latest(tx);
    if (current.revision !== revision) {
      await audit(tx, staffId, "home.publish", String(revision), "Stale homepage revision", "DENIED");
      return { stale: true as const };
    }

    const publishedAt = new Date();
    await tx.homeVersion.updateMany({
      where: { publishedAt: { not: null }, revision: { not: current.revision } },
      data: { publishedAt: null },
    });
    const published = await tx.homeVersion.update({
      where: { revision: current.revision },
      data: { publishedAt },
    });
    // Consume the published revision. The copy is the next editable draft, which
    // makes every in-flight request based on the published revision stale.
    const draft = await tx.homeVersion.create({
      data: {
        revision: current.revision + 1,
        sections: published.sections as Prisma.InputJsonValue,
        scheduledAt: published.scheduledAt,
        authorId: staffId,
      },
    });
    await audit(tx, staffId, "home.publish", String(published.revision), "Published homepage revision");
    const body = publishHomeResponse.parse({
      revision: draft.revision,
      sections: draft.sections,
      scheduledAt: draft.scheduledAt?.toISOString() ?? null,
      publishedRevision: published.revision,
    });
    return { stale: false as const, body };
  });
}
