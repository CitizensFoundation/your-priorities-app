import { runLocalMigrations } from "./migration.js";
import { YourPrioritiesApi } from "./app.js";
import { installProcessHandlers } from "./application/errors.js";
import log from "./utils/loggerTs.js";

installProcessHandlers();
let stage = "database initialization and migrations";
try {
  await runLocalMigrations();
  stage = "API initialization and listener";
  await new YourPrioritiesApi().listen();
} catch (error) {
  log.error("Server failed to start", {
    stage,
    error: error instanceof Error ? error.name : "Unknown",
    code:
      error && typeof error === "object" && "code" in error
        ? error.code
        : undefined,
  });
  process.exit(1);
}
