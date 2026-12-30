import test from "node:test";
import assert from "node:assert/strict";
import createImageModel from "../models/image.js";

import { DataTypes } from "../models/schema.js";
import type { BackendSequelize } from "../models/types.js";
import type { YpRequest } from "../httpTypes.js";
import type { Response } from "express";

type Reference = { id: number };
type Links = Record<string, Reference[]>;
interface Fixture {
  imageRecord: Reference & {
    user_id?: number;
    deleted: boolean;
    saveCallCount: number;
    save(): Promise<void>;
  };
  postWithImage?: Links;
  groupWithImage?: Links | null;
  remainingAssociations: Links;
  remainingPostHeaderImageCount?: number;
  associations?: Record<string, { associationType: "BelongsToMany" }>;
}

const createResponse = () => {
  return {
    body: null as unknown,
    statusCode: null as number | null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.body = body;
      return this;
    },
  };
};

const setupImageModel = ({
  imageRecord,
  postWithImage,
  groupWithImage,
  remainingAssociations,
  remainingPostHeaderImageCount = 0,
  associations,
}: Fixture) => {
  const post = {
    cover_media_type: undefined as string | undefined,
    saveCallCount: 0,
    removedHeaderImages: [] as number[],
    removedPostImages: [] as number[],
    removedUserImages: [] as number[],
    async save() {
      this.saveCallCount += 1;
    },
    async removePostHeaderImage(image: Reference) {
      this.removedHeaderImages.push(image.id);
    },
    async countPostHeaderImages() {
      return remainingPostHeaderImageCount;
    },
    async removePostImage(image: Reference) {
      this.removedPostImages.push(image.id);
    },
    async removePostUserImage(image: Reference) {
      this.removedUserImages.push(image.id);
    },
  };

  const group = {
    removedLogoImages: [] as number[],
    async removeGroupLogoImage(image: Reference) {
      this.removedLogoImages.push(image.id);
    },
  };

  const sequelize = {
    define() {
      return {};
    },
    models: {
      Group: {
        async findByPk() {
          return groupWithImage !== undefined ? group : null;
        },
        async findOne() {
          return groupWithImage;
        },
      },
      Post: {
        async findByPk() {
          return post;
        },
        async findOne() {
          return postWithImage;
        },
      },
    },
  };

  const model = createImageModel(
    sequelize as unknown as BackendSequelize,
    DataTypes,
  );
  Object.assign(sequelize.models, { Image: model });
  Object.assign(model, {
    associations: associations ?? {
      PostImages: { associationType: "BelongsToMany" },
      PostHeaderImages: { associationType: "BelongsToMany" },
      PostUserImages: { associationType: "BelongsToMany" },
    },
    async findByPk(_id: unknown, options?: { include?: unknown }) {
      return options?.include ? remainingAssociations : imageRecord;
    },
  });
  const Image = {
    removeImageFromCollection(
      req: Pick<YpRequest, "params" | "query" | "user">,
      res: ReturnType<typeof createResponse>,
    ) {
      return model.removeImageFromCollection(
        req as YpRequest,
        res as unknown as Response,
      );
    },
  };
  return { Image, post, group };
};

test("removeImageFromCollection detaches shared post header images without deleting the image", async () => {
  const imageRecord = {
    id: 42,
    deleted: false,
    saveCallCount: 0,
    async save() {
      this.saveCallCount += 1;
    },
  };

  const { Image, post } = setupImageModel({
    imageRecord,
    postWithImage: {
      PostHeaderImages: [{ id: 42 }],
      PostImages: [],
      PostUserImages: [],
    },
    remainingAssociations: {
      PostImages: [],
      PostHeaderImages: [{ id: 42 }],
      PostUserImages: [],
    },
  });

  const res = createResponse();

  await Image.removeImageFromCollection(
    {
      params: {
        imageId: "42",
        postId: "10",
      },
      query: {},
    },
    res,
  );

  assert.deepEqual(post.removedHeaderImages, [42]);
  assert.equal(imageRecord.deleted, false);
  assert.equal(imageRecord.saveCallCount, 0);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { message: "Image removed from collection" });
});

test("removeImageFromCollection still deletes unshared post images", async () => {
  const imageRecord = {
    id: 99,
    deleted: false,
    saveCallCount: 0,
    async save() {
      this.saveCallCount += 1;
    },
  };

  const { Image, post } = setupImageModel({
    imageRecord,
    postWithImage: {
      PostHeaderImages: [],
      PostImages: [{ id: 99 }],
      PostUserImages: [],
    },
    remainingAssociations: {
      PostImages: [],
      PostHeaderImages: [],
      PostUserImages: [],
    },
  });

  const res = createResponse();

  await Image.removeImageFromCollection(
    {
      params: {
        imageId: "99",
        postId: "10",
      },
      query: {},
    },
    res,
  );

  assert.deepEqual(post.removedPostImages, [99]);
  assert.equal(imageRecord.deleted, true);
  assert.equal(imageRecord.saveCallCount, 1);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { message: "Image removed from collection" });
});

test("removeByUserIdOnly detaches the current collection before preserving shared images", async () => {
  const imageRecord = {
    id: 77,
    user_id: 850,
    deleted: false,
    saveCallCount: 0,
    async save() {
      this.saveCallCount += 1;
    },
  };

  const { Image, group } = setupImageModel({
    imageRecord,
    groupWithImage: {
      GroupLogoImages: [{ id: 77 }],
    },
    remainingAssociations: {
      GroupLogoImages: [{ id: 77 }],
      CommunityLogoImages: [],
    },
    associations: {
      GroupLogoImages: { associationType: "BelongsToMany" },
      CommunityLogoImages: { associationType: "BelongsToMany" },
    },
  });

  const res = createResponse();

  await Image.removeImageFromCollection(
    {
      params: {
        groupId: "55",
        imageId: "77",
      },
      query: {
        removeByUserIdOnly: "true",
      },
      user: {
        id: 850,
      },
    },
    res,
  );

  assert.deepEqual(group.removedLogoImages, [77]);
  assert.equal(imageRecord.deleted, false);
  assert.equal(imageRecord.saveCallCount, 0);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { message: "Image removed from collection" });
});

test("removeByUserIdOnly directly deletes unattached uploads owned by the current user", async () => {
  const imageRecord = {
    id: 88,
    user_id: 850,
    deleted: false,
    saveCallCount: 0,
    async save() {
      this.saveCallCount += 1;
    },
  };

  const { Image, group } = setupImageModel({
    imageRecord,
    groupWithImage: null,
    remainingAssociations: {
      GroupLogoImages: [],
    },
    associations: {
      GroupLogoImages: { associationType: "BelongsToMany" },
    },
  });

  const res = createResponse();

  await Image.removeImageFromCollection(
    {
      params: {
        groupId: "55",
        imageId: "88",
      },
      query: {
        removeByUserIdOnly: "true",
      },
      user: {
        id: 850,
      },
    },
    res,
  );

  assert.deepEqual(group.removedLogoImages, []);
  assert.equal(imageRecord.deleted, true);
  assert.equal(imageRecord.saveCallCount, 1);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { message: "Image removed from collection" });
});

test("removing the only post header image resets cover_media_type", async () => {
  const imageRecord = {
    id: 123,
    deleted: false,
    saveCallCount: 0,
    async save() {
      this.saveCallCount += 1;
    },
  };

  const { Image, post } = setupImageModel({
    imageRecord,
    postWithImage: {
      PostHeaderImages: [{ id: 123 }],
      PostImages: [],
      PostUserImages: [],
    },
    remainingAssociations: {
      PostImages: [],
      PostHeaderImages: [],
      PostUserImages: [],
    },
    remainingPostHeaderImageCount: 0,
  });
  post.cover_media_type = "image";

  const res = createResponse();

  await Image.removeImageFromCollection(
    {
      params: {
        imageId: "123",
        postId: "10",
      },
      query: {},
    },
    res,
  );

  assert.deepEqual(post.removedHeaderImages, [123]);
  assert.equal(post.cover_media_type, "none");
  assert.equal(post.saveCallCount, 1);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { message: "Image removed from collection" });
});

test("removing one post header image keeps cover_media_type when others remain", async () => {
  const imageRecord = {
    id: 124,
    deleted: false,
    saveCallCount: 0,
    async save() {
      this.saveCallCount += 1;
    },
  };

  const { Image, post } = setupImageModel({
    imageRecord,
    postWithImage: {
      PostHeaderImages: [{ id: 124 }],
      PostImages: [],
      PostUserImages: [],
    },
    remainingAssociations: {
      PostImages: [],
      PostHeaderImages: [{ id: 999 }],
      PostUserImages: [],
    },
    remainingPostHeaderImageCount: 1,
  });
  post.cover_media_type = "image";

  const res = createResponse();

  await Image.removeImageFromCollection(
    {
      params: {
        imageId: "124",
        postId: "10",
      },
      query: {},
    },
    res,
  );

  assert.deepEqual(post.removedHeaderImages, [124]);
  assert.equal(post.cover_media_type, "image");
  assert.equal(post.saveCallCount, 0);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { message: "Image removed from collection" });
});
