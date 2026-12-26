import type { Image } from "./instances.js";
import type { DbId, Done } from "./methods.js";
import type { Table } from "./types.js";

export function attachImage(
  images: Table<"Image">,
  id: DbId | undefined,
  attach: (image: Image) => Promise<unknown>,
  done: Done,
) {
  if (!id) return done();
  images
    .findByPk(id)
    .then((image) => (image ? attach(image) : undefined))
    .then(
      () => done(),
      (error) => done(error),
    );
}

export function lastImageUrl(images: Image[] | undefined, formatId: number) {
  const formats = images?.at(-1)?.formats;
  if (!formats) return "";
  const urls: string[] = JSON.parse(formats);
  if (urls?.length) return urls[formatId];
}
