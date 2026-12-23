import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./dist/generated/client.js";
import { databaseUrl } from "./dist/connection.js";

// Owner-only fixture setup for disposable databases. Never export from the runtime package.
export const fixtureDb = new PrismaClient({
  adapter: new PrismaPg({
    options: "-c timezone=UTC",
    connectionString: databaseUrl(process.env.MIGRATION_DATABASE_URL, "matka_migrate"),
    max: 2,
  }),
});
