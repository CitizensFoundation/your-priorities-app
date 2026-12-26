import type { Database } from "../models/types.js";
import { type Args, positiveInt, argument, runCommand } from "./command.js";
import { join } from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { argumentsForPost } from "./reports/points.js";
import { createdOrder } from "./reports/csv.js";
export async function exportPostsDataSetForDomain(
  db: Database,
  [value, output]: Args,
) {
  const id = positiveInt(value, "domain ID");
  const root = argument(output, "output folder");
  const posts = await db.Post.findAll({
    attributes: ["id", "name", "description", "language"],
    order: createdOrder,
    include: [
      {
        model: db.Group,
        attributes: [],
        required: true,
        where: { access: db.Group.ACCESS_PUBLIC },
        include: [
          {
            model: db.Community,
            attributes: [],
            required: true,
            where: { access: db.Community.ACCESS_PUBLIC },
            include: [
              {
                model: db.Domain,
                attributes: [],
                required: true,
                where: { id },
              },
            ],
          },
        ],
      },
      { model: db.User, attributes: [], required: true },
      {
        model: db.Point,
        separate: true,
        attributes: ["id", "post_id", "content", "value"],
        order: createdOrder,
        include: [
          {
            model: db.PointRevision,
            separate: true,
            attributes: ["id", "point_id", "content"],
            order: createdOrder,
          },
        ],
      },
    ],
  });
  for (const folder of ["all", "posts", "points_for", "points_against"])
    await mkdir(join(root, folder), { recursive: true, mode: 0o700 });
  const save = (file: string, content: string) =>
    writeFile(join(root, file), content, { mode: 0o600 });
  const descriptions: string[] = [],
    positive: string[] = [],
    negative: string[] = [];
  for (const post of posts) {
    const language =
      post.language && /^[A-Za-z0-9_-]+$/.test(post.language)
        ? post.language
        : "??";
    const [yes, no] = argumentsForPost(post);
    const description = "Name: " + post.name + "\n\n" + post.description;
    descriptions.push(description);
    if (yes) positive.push(yes);
    if (no) negative.push(no);
    await save(`posts/${post.id}_post_${language}.txt`, description);
    await save(`points_for/${post.id}_post_points_for_${language}.txt`, yes);
    await save(
      `points_against/${post.id}_post_points_against_${language}.txt`,
      no,
    );
  }
  await save("all/all_posts.txt", descriptions.join("\n\n"));
  await save("all/all_post_points_for.txt", positive.join("\n\n"));
  await save("all/all_post_points_against.txt", negative.join("\n\n"));
  return posts.length;
}
if (import.meta.main) await runCommand(exportPostsDataSetForDomain);
