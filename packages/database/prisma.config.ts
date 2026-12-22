import { defineConfig } from "prisma/config";
import { databaseUrl } from "./src/connection";

const url = process.env.MIGRATION_DATABASE_URL;

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: url ? { url: databaseUrl(url, "matka_migrate") } : undefined,
});
