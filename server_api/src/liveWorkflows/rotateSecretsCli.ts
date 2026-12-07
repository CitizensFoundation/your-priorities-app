import { Sequelize } from "sequelize";
import { applicationPostgresConfig, asSequelizeConfig, hasApplicationDatabase } from "../utils/connectionPolicy.js";
import { rotateWorkflowSecrets } from "./rotateSecrets.js";
import { SecretBox } from "./secrets.js";
import { SequelizeWorkflowStore } from "./store.js";

if (!hasApplicationDatabase()) throw new Error("Configure the application database before workflow credential rotation");
const config = applicationPostgresConfig();
const database = new Sequelize({ ...asSequelizeConfig(config), logging: false });
try {
  const count = await rotateWorkflowSecrets(new SequelizeWorkflowStore(database), SecretBox.fromEnv());
  console.info(`Re-encrypted ${count} workflow credentials.`);
} finally {
  await database.close();
}
