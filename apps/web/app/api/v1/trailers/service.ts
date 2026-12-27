import "server-only";
import { readFile } from "node:fs/promises";
import type { Prisma } from "@matka/database";
import { availableAt } from "../availability";

// Only the simulation can deliver video until signed streaming exists, so outside
// development no trailer is offered or served.
function playable(time: Date) {
  return {
    approvedForPreview: true,
    asset: { state: "READY" as const, providerLibraryId: "matka-demo" },
    title: availableAt(time),
  };
}
const delivers = () => process.env.MATKA_ENV === "development";

// The most recently changed trailer anyone signed in may watch, for the plans screen.
export async function featuredTrailer(db: Prisma.TransactionClient, time = new Date()) {
  if (!delivers()) return null;
  const trailer = await db.trailer.findFirst({
    where: playable(time),
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    select: { title: { select: { id: true, name: true, rating: true, descriptors: true } } },
  });
  if (!trailer) return null;
  const { id, name, rating, descriptors } = trailer.title;
  return { titleId: id, name, rating: rating ?? "", descriptors };
}

// One title's trailer as video, or null when this viewer side may not see it.
export async function trailerClip(db: Prisma.TransactionClient, titleId: string, time = new Date()) {
  if (!delivers()) return null;
  const found = await db.trailer.findFirst({
    where: { ...playable(time), titleId },
    select: { id: true },
  });
  // Every simulated trailer plays the same original demo clip.
  return found ? new Uint8Array(await readFile("media/1-360.webm")) : null;
}
