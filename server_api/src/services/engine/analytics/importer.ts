import models from "../../../models/index.cjs";
import { collections, configured, importCollection } from "./manager.js";

export async function importAll(onlyUpdatePosts = false) {
  if (!configured())
    throw new Error(
      "Set AC_ANALYTICS_BASE_URL, AC_ANALYTICS_CLUSTER_ID and AC_ANALYTICS_KEY before importing.",
    );
  if (onlyUpdatePosts) return importCollection("posts");
  for (const collection of collections) await importCollection(collection);
}

if (import.meta.main) {
  try {
    await importAll(process.argv[2] === "onlyUpdatePosts");
  } finally {
    await models.sequelize.close();
  }
}
