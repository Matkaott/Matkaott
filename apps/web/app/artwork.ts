import { readFile } from "node:fs/promises";
import { join } from "node:path";

export async function placeholder(name: "hero.png" | "posters.png") {
  if (process.env.MATKA_ENV !== "development") return new Response(null, { status: 404 });
  const file = join(process.cwd(), "../../prototype/public", name);
  return new Response(await readFile(file), {
    headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=3600" },
  });
}
