import type { Database } from "../models/types.js";
import { type Args, argument, positiveInt, runReport } from "./command.js";
import { Reader } from "@maxmind/geoip2-node";
export async function analyzeEndorsementsByCountry(
  db: Database,
  [id, file]: Args,
) {
  const postId = positiveInt(id, "post ID");
  const reader = await Reader.open(argument(file, "local GeoIP database"));
  const rows = await db.Endorsement.findAll({
    attributes: ["ip_address", "value"],
    include: [
      { model: db.Post, attributes: [], where: { id: postId }, required: true },
    ],
  });
  const countries = new Map<
    string,
    { total: number; up: number; down: number }
  >();
  for (const row of rows) {
    let country = "Unknown";
    try {
      country = reader.country(row.ip_address).country?.names.en ?? country;
    } catch {
      // Private and malformed addresses may not exist in the local database.
    }
    const result = countries.get(country) ?? { total: 0, up: 0, down: 0 };
    result.total++;
    if (row.value > 0) result.up++;
    else if (row.value < 0) result.down++;
    countries.set(country, result);
  }
  return Object.fromEntries(countries);
}
if (import.meta.main) await runReport(analyzeEndorsementsByCountry);
