import "server-only";
import { readFile } from "node:fs/promises";
import type { Prisma } from "@matka/database";
import { availableAt, deliverableTrailer, deliversTrailers } from "../availability";

const playable = (time: Date) => ({ ...deliverableTrailer, title: availableAt(time) });

// The most recently changed trailer anyone signed in may watch, for the plans screen.
export async function featuredTrailer(db: Prisma.TransactionClient, time = new Date()) {
  if (!deliversTrailers()) return null;
  const trailer = await db.trailer.findFirst({
    where: playable(time),
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    select: { title: { select: { id: true, name: true, rating: true, ratingAdvice: true, descriptors: true } } },
  });
  if (!trailer) return null;
  const { id, name, rating, ratingAdvice, descriptors } = trailer.title;
  return { titleId: id, name, rating: rating ?? "", advice: ratingAdvice, descriptors };
}

// One title's trailer as video, or null when this viewer side may not see it.
export async function trailerClip(db: Prisma.TransactionClient, titleId: string, time = new Date()) {
  if (!deliversTrailers()) return null;
  const found = await db.trailer.findFirst({
    where: { ...playable(time), titleId },
    select: { id: true },
  });
  // Every simulated trailer plays the same original demo clip.
  return found ? new Uint8Array(await readFile("media/1-360.webm")) : null;
}
