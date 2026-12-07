// The CLI can run against either the source checkout or the compiled config directory.
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const compiled = join(__dirname, "../utils/connectionPolicy.js");
const { sequelizePostgresConfig } = existsSync(compiled)
  ? require(compiled)
  : require("tsx/cjs/api").require("../src/utils/connectionPolicy.ts", __filename);

module.exports = { get production() { return sequelizePostgresConfig(process.env.DATABASE_URL); } };
