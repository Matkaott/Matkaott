import { playback } from "../service";

export async function POST(request: Request, { params }: { params: Promise<{ action: string }> }) {
  return playback(request, (await params).action);
}
