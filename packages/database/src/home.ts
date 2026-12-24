import { enqueue } from "./enqueue.js";
import {
  homeDraft,
  publishHomeResponse,
  scheduleHomeResponse,
  type SaveHomeRequest,
} from "@matka/contracts/v1";
import type { Prisma } from "./generated/client.js";

type Db = Prisma.TransactionClient;
type Database = typeof import("./index.js")["db"];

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
  note?: string,
) {
  await tx.staffAuditRecord.create({
    data: {
      actorStaffId: staffId,
      action,
      resourceType: "homepage",
      resourceId,
      reason,
      outcome,
      metadata: note ? { note } : undefined,
    },
  });
}

export async function saveHome(db: Database, staffId: string, input: SaveHomeRequest) {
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
    await audit(tx, staffId, "home.save", String(saved.revision), "Saved draft", "SUCCESS", input.note);
    return { stale: false as const, saved };
  });
}

export const homeTopic = "home.publish";

export async function publishHome(tx: Db, staffId: string, revision: number, scheduled = false) {
  await lockHomepage(tx);
  const current = await latest(tx);
  if (current.revision !== revision) {
    await audit(tx, staffId, "home.publish", String(revision), "Stale homepage revision", "DENIED");
    return { stale: true as const };
  }

  const publishedAt = new Date();
  if (scheduled) {
    const permission = { permission: { key: "homepage.publish" } };
    const publisher = await tx.staffIdentity.findFirst({
      where: {
        id: staffId,
        disabledAt: null,
        OR: [
          { permissionGrants: { some: permission } },
          { roleGrants: { some: { role: { permissions: { some: permission } } } } },
        ],
      },
    });
    if (!publisher) {
      await audit(tx, staffId, "home.publish", String(revision), "Scheduled permission revoked", "DENIED");
      return { stale: true as const };
    }
    if (!current.scheduledAt || current.scheduledAt > publishedAt) throw new Error("Homepage is not due");
  }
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
      scheduledAt: null,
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
}

// Revision one was installed live by the original publication migration.
async function publishedRevisions(tx: Db, live: number) {
  const records = await tx.staffAuditRecord.findMany({
    where: { action: "home.publish", resourceType: "homepage", outcome: "SUCCESS" },
    select: { resourceId: true },
  });
  return [...new Set([1, ...records.map((row) => Number(row.resourceId))])]
    .filter((id) => id > 0 && id < live)
    .sort((a, b) => b - a);
}

export async function editorHome(tx: Db) {
  await lockHomepage(tx);
  const draft = await latest(tx);
  const live = await tx.homeVersion.findFirstOrThrow({ where: { publishedAt: { not: null } } });
  const revisions = await publishedRevisions(tx, live.revision);
  const rows = await tx.homeVersion.findMany({
    where: { revision: { in: [...revisions, draft.revision] } },
    select: { revision: true, author: { select: { displayName: true } } },
  });
  const editors = new Map(rows.map((row) => [row.revision, row.author?.displayName ?? "System"]));
  const edits = await tx.staffAuditRecord.findMany({
    where: { resourceType: "homepage", action: { in: ["home.save", "home.restore"] }, outcome: "SUCCESS" },
    select: { resourceId: true, reason: true, metadata: true },
  });
  const notes = new Map(
    edits.map(({ resourceId, reason, metadata }) => {
      const note = metadata && typeof metadata === "object" && "note" in metadata ? metadata.note : null;
      return [Number(resourceId), typeof note === "string" ? note : reason];
    }),
  );
  const history = revisions.map((revision) => ({
    revision,
    editor: editors.get(revision) ?? "System",
    note: notes.get(revision) ?? (revision === 1 ? "Initial homepage" : "Republished layout"),
  }));
  const job = await tx.job.findUnique({
    where: { topic_key: { topic: homeTopic, key: String(draft.revision) } },
  });
  return {
    ...draft,
    editor: editors.get(draft.revision) ?? "System",
    history,
    scheduled: !!job && !job.completedAt && job.attempts < 5,
  };
}

export async function planHome(tx: Db, staffId: string, revision: number, sourceRevision?: number) {
  const draft = await editorHome(tx);
  if (revision !== draft.revision) return { error: "STALE_REVISION" } as const;
  if (sourceRevision !== undefined) {
    if (!draft.history.some((item) => item.revision === sourceRevision))
      return { error: "INVALID_REQUEST" } as const;
    const source = await tx.homeVersion.findUniqueOrThrow({ where: { revision: sourceRevision } });
    const saved = await tx.homeVersion.create({
      data: { revision: revision + 1, authorId: staffId, sections: source.sections as Prisma.InputJsonValue },
    });
    await audit(
      tx,
      staffId,
      "home.restore",
      String(saved.revision),
      `Restored published revision ${sourceRevision}`,
    );
    return {
      body: homeDraft.parse({ revision: saved.revision, sections: saved.sections, scheduledAt: null }),
    };
  }
  if (!draft.scheduledAt || draft.scheduledAt <= new Date()) return { error: "INVALID_REQUEST" } as const;
  const key = String(revision);
  if (!(await enqueue(tx, homeTopic, key, { staffId }))) return { error: "STALE_REVISION" } as const;
  await tx.job.update({
    where: { topic_key: { topic: homeTopic, key } },
    data: { availableAt: draft.scheduledAt },
  });
  await audit(tx, staffId, "home.schedule", key, "Scheduled saved revision");
  return { body: scheduleHomeResponse.parse({ revision, scheduledAt: draft.scheduledAt.toISOString() }) };
}
