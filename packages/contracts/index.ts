export function startupEvent(service: "web" | "worker") {
  return { service, event: "started" } as const;
}
