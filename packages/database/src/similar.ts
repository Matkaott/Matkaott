import type { Prisma } from "./generated/client.js";
import { eligibleTitle } from "./title.js";

type Tx = Prisma.TransactionClient;

// Names the model and how its input text is built. Changing either needs a new name, which
// makes the worker embed every title again. Vectors of different names are never compared.
export const embeddingModel = "paraphrase-multilingual-MiniLM-L12-v2/1";

// On invented test titles, related pairs mostly score above this and unrelated ones below it.
const minimumScore = 0.3;

// Released titles whose text has not been embedded since their last change. Every staff edit
// and publication step raises the revision.
export function titlesToEmbed(db: Tx, limit = 10) {
  return db.$queryRaw<{ id: string; revision: number; name: string; synopsis: string | null; genres: string[] }[]>`
    SELECT t.id, t.revision, t.name, t.synopsis, t.genres FROM "Title" t
    LEFT JOIN "TitleEmbedding" e ON e."titleId" = t.id
    WHERE t.state = ${eligibleTitle.state}::"TitleState" AND t.rating = ${eligibleTitle.rating}
      AND t."indiaAvailable" = ${eligibleTitle.indiaAvailable}
      AND (e."titleId" IS NULL OR e.revision <> t.revision OR e.model <> ${embeddingModel})
    ORDER BY e."updatedAt" NULLS FIRST, t.id LIMIT ${limit}`;
}

export async function saveEmbedding(db: Tx, titleId: string, revision: number, vector: number[]) {
  const data = { model: embeddingModel, revision, vector, updatedAt: new Date() };
  await db.titleEmbedding.upsert({ where: { titleId }, create: { titleId, ...data }, update: data });
}

// Orders the candidates by likeness to one title, closest first, leaving out unrelated ones.
// Vectors have length one, so the sum of products is their cosine similarity. This compares
// every candidate, which suits a catalogue of up to a few thousand titles.
export async function rankSimilar(db: Tx, titleId: string, candidates: string[], limit: number) {
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM (
      SELECT c."titleId" AS id,
        (SELECT sum(a * b) FROM unnest(c.vector, s.vector) pair(a, b)) AS score
      FROM "TitleEmbedding" s JOIN "TitleEmbedding" c ON c.model = s.model AND c."titleId" <> s."titleId"
      WHERE s."titleId" = ${titleId}::uuid AND s.model = ${embeddingModel}
        AND c."titleId" = ANY(${candidates}::uuid[])
    ) scored WHERE score >= ${minimumScore}
    ORDER BY score DESC, id LIMIT ${limit}`;
  return rows.map(({ id }) => id);
}
