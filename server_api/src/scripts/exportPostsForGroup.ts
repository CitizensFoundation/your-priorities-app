import type { Database } from "../models/types.js";
import { type Args, positiveInt, runCommand } from "./command.js";
import { linkTo } from "./csvInput.js";
import { saveCsv } from "./reports/csv.js";
import { argumentsForPost } from "./reports/points.js";
export async function exportPostsForGroup(
  _db: Database,
  [value, prefix, file]: Args,
) {
  const { reportGroup, reportRows, postLinks } =
    await import("../services/engine/reports/reportRows.js");
  const group = await reportGroup(positiveInt(value, "group ID"));
  const posts = await reportRows(group);
  const header = [
    "Id",
    "Post id",
    "email",
    "User Name",
    "Post Name",
    "Description",
    "Url",
    "Category",
    "Latitude",
    "Longitude",
    "Up Votes",
    "Down Votes",
    "Points Count",
    "Points For",
    "Points Against",
    "Images",
  ];
  return saveCsv(
    file,
    header,
    posts.map((post, i) => [
      i + 1,
      post.id,
      post.User?.email,
      post.User?.name,
      post.name,
      post.description,
      linkTo(prefix || "https://yrpri.org", "post", post.id),
      post.Category?.name,
      post.location?.latitude,
      post.location?.longitude,
      post.counter_endorsements_up,
      post.counter_endorsements_down,
      post.counter_points,
      ...argumentsForPost(post),
      postLinks(post).images,
    ]),
  );
}
if (import.meta.main) await runCommand(exportPostsForGroup);
