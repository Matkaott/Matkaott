import { startupEvent } from "@matka/contracts";

export function register() {
  console.log(JSON.stringify(startupEvent("web")));
}
