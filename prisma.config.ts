import { defineConfig } from "prisma/config";
import { loadEnvFileIfPresent } from "./prisma/load-env.ts";

// Prisma 7 no longer reads .env on its own; Node's built-in loader does it
// without adding a dependency.
loadEnvFileIfPresent();

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "node prisma/seed.ts",
  },
  datasource: {
    url: process.env.DATABASE_URL,
  },
});
