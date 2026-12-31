import type { Transaction } from "sequelize";
import type { Alias } from "./joins.js";
import type { Image } from "./instances.js";
import type { DbId, Done } from "./methods.js";
import type { Table } from "./types.js";

export function attachImage(
  images: Table<"Image">,
  id: DbId | undefined,
  attach: (image: Image) => Promise<unknown>,
  done: Done,
  transaction?: Transaction,
) {
  if (!id) return done();
  images
    .findByPk(id, { transaction })
    .then((image) => (image ? attach(image) : undefined))
    .then(
      () => done(),
      (error) => done(error),
    );
}

export function lastImageUrl(
  images: Pick<Image, "formats">[] | undefined,
  formatId: number,
) {
  const formats = images?.at(-1)?.formats;
  if (!formats) return "";
  const urls: string[] = JSON.parse(formats);
  if (urls?.length) return urls[formatId];
}

export async function hasRemainingCollectionAssociations(
  Image: Table<"Image">,
  imageId: number,
  transaction?: Transaction,
) {
  const associations = Object.entries(Image.associations || {}).filter(
    ([, association]) => association.associationType === "BelongsToMany",
  );
  const includes = associations.map(([associationName]) => ({
    association: associationName as Alias<Image>,
    required: false,
    through: { attributes: [] },
  }));

  if (!includes.length) {
    return false;
  }

  const imageWithAssociations = await Image.findByPk(imageId, {
    transaction,
    include: includes,
  });

  if (!imageWithAssociations) {
    return false;
  }

  return includes.some(({ association }) => {
    const associatedRecords = imageWithAssociations[association];
    return Array.isArray(associatedRecords) && associatedRecords.length > 0;
  });
}
