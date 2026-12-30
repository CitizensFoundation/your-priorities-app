// The CommonJS and ESM loaders in tsx must share one configured transport set.
import { buildLogger } from "./loggerCoreTs.js";
const logger = buildLogger();
export = logger;
