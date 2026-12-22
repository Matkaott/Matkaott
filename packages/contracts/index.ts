export function startupEvent(service: "web" | "worker", environment: string | undefined) {
  if (environment !== "development" && environment !== "staging" && environment !== "production") {
    throw new Error("Set MATKA_ENV to development, staging or production");
  }
  return { service, event: "started", environment } as const;
}
