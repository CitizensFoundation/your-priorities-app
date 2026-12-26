// Legacy scripts use require(".../logger.cjs"). Keep one transport set per process.
import { logger } from "./loggerTs.js";
export = logger;
