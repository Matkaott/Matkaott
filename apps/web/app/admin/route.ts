export function GET() {
  return new Response("Staff access is disabled.", {
    status: 403,
    headers: { "Cache-Control": "no-store" },
  });
}
