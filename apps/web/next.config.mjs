import { startupEvent } from "@matka/contracts";
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_SERVER } from "next/constants.js";

export default function config(phase) {
  if (phase === PHASE_DEVELOPMENT_SERVER || phase === PHASE_PRODUCTION_SERVER) {
    console.log(JSON.stringify(startupEvent("web", process.env.MATKA_ENV)));
  }
  return {};
}
