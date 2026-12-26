import { runLocalMigrations } from "./migration.js";
import { YourPrioritiesApi } from "./app.js";
import { installProcessHandlers } from "./application/errors.js";
import log from "./utils/loggerTs.js";

installProcessHandlers();
try {
  await runLocalMigrations();
  await new YourPrioritiesApi().listen();
} catch (error) {
  log.error("Server failed to start", { error });
  process.exit(1);
}
