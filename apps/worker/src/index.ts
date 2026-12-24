import { startupEvent } from "@matka/contracts";

console.log(JSON.stringify(startupEvent("worker", process.env.MATKA_ENV)));

if (process.env.DATABASE_URL) {
  const { runHomePublication } = await import("./home.ts");
  const { setTimeout: delay } = await import("node:timers/promises");
  while (true) {
    try {
      const result = await runHomePublication();
      if (result === "completed") continue;
      if (result !== "idle") console.error(JSON.stringify({ event: "home.publish", result }));
    } catch {
      console.error(JSON.stringify({ event: "home.worker.unavailable" }));
    }
    await delay(5000);
  }
}
