import { startupEvent } from "@matka/contracts";

console.log(JSON.stringify(startupEvent("worker", process.env.MATKA_ENV)));

if (process.env.DATABASE_URL) {
  const { runHomePublication } = await import("./home.ts");
  const { runTitlePublication, runTitleReconciliation } = await import("./title.ts");
  const { runVideoReconciliation } = await import("./video.ts");
  const { runArtworkMove } = await import("./artwork.ts");
  const { runTitleEmbedding } = await import("./embedding.ts");
  const { setTimeout: delay } = await import("node:timers/promises");
  const queues = [
    ["home.publish", runHomePublication],
    ["title.publish", runTitlePublication],
  ] as const;
  while (true) {
    let busy = false;
    for (const [event, run] of queues) {
      try {
        const result = await run();
        if (result === "completed") busy = true;
        else if (result !== "idle") console.error(JSON.stringify({ event, result }));
      } catch {
        console.error(JSON.stringify({ event: `${event}.unavailable` }));
      }
    }
    if (busy) continue;
    try {
      await runTitleReconciliation();
    } catch {
      console.error(JSON.stringify({ event: "title.reconcile.unavailable" }));
    }
    try {
      await runVideoReconciliation();
    } catch {
      console.error(JSON.stringify({ event: "video.reconcile.unavailable" }));
    }
    try {
      await runArtworkMove();
    } catch {
      console.error(JSON.stringify({ event: "artwork.move.unavailable" }));
    }
    try {
      await runTitleEmbedding();
    } catch {
      console.error(JSON.stringify({ event: "title.embed.unavailable" }));
    }
    await delay(5000);
  }
}
