import { homeTopic, publishHome } from "@matka/database";
import { runNext } from "./jobs.ts";

export function runHomePublication() {
  return runNext(homeTopic, async (tx, { key, payload }) => {
    if (
      !payload ||
      typeof payload !== "object" ||
      !("staffId" in payload) ||
      typeof payload.staffId !== "string"
    )
      throw new Error("Missing homepage publisher");
    await publishHome(tx, payload.staffId, Number(key), true);
  });
}
