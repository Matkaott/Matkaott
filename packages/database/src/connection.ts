export function databaseUrl(value: string | undefined, role: "matka_app" | "matka_migrate") {
  const url = value && URL.parse(value);
  if (
    !url || !["postgres:", "postgresql:"].includes(url.protocol) ||
    url.username !== role || !url.password || !url.hostname || url.pathname.length < 2 ||
    [...url.searchParams.keys()].some(key => key !== "sslmode")
  ) {
    throw new Error(`Expected a PostgreSQL URL for ${role} with a password and database name`);
  }
  return url.href;
}
