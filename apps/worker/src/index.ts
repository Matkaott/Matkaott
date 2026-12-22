import { startupEvent } from "@matka/contracts";

console.log(JSON.stringify(startupEvent("worker", process.env.MATKA_ENV)));
