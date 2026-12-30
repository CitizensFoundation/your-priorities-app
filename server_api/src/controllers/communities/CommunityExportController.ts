import { CollectionExports } from "../shared/CollectionExports.js";

export class CommunityExportController {
  static readonly users = CollectionExports.csv("community", "users");
  static readonly logins = CollectionExports.csv("community", "logins");
}
