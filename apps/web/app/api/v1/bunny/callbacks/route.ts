import { bunnyCallback } from "../callbacks";

export async function POST(request: Request) {
  return bunnyCallback(request);
}
