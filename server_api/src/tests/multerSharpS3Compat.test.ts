import test from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";

import createStorage from "../utils/multerSharpS3Compat.js";

import type { Request } from "express";
import type {
  DeleteObjectCommand,
  DeleteObjectCommandInput,
  S3Client,
} from "@aws-sdk/client-s3";

type Params = {
  Bucket: string;
  Key: string;
  ContentType: string;
  Body: PassThrough;
};
type Client = ReturnType<typeof createMockS3>["s3"];
type Options = Omit<Parameters<typeof createStorage>[0], "s3"> & { s3: Client };
type MockDependencies = {
  mockSharp: ReturnType<typeof createMockSharp>;
  mockMimeTypes: { contentType: (format: string) => string };
};

const loadMulterSharpS3Compat = ({
  mockSharp,
  mockMimeTypes,
}: MockDependencies) => {
  const dependencies = {
    sharp: mockSharp,
    mime: mockMimeTypes,
    Upload: class MockUpload {
      constructor(readonly options: { client: Client; params: Params }) {}
      done() {
        return this.options.client.upload(this.options.params);
      }
      abort() {}
    },
  };
  return (options: Options) =>
    createStorage(
      { ...options, s3: options.s3 as unknown as S3Client },
      dependencies as unknown as Parameters<typeof createStorage>[1],
    );
};

const createMockSharp = (requestedFormats: string[]) => () => {
  let selectedFormat: string | undefined;
  const stream = Object.assign(new PassThrough(), {
    resize() {
      return this;
    },
    toFormat(format: string) {
      selectedFormat = format;
      requestedFormats.push(format);
      return this;
    },
  });
  process.nextTick(() =>
    stream.end(Buffer.from("formatted:" + (selectedFormat || "original"))),
  );
  return stream;
};

function gifUpload(): Express.Multer.File & { outputFormat: "gif" } {
  const buffer = Buffer.from("source");
  const stream = new PassThrough();
  stream.end(buffer);
  return {
    mimetype: "image/gif",
    originalname: "animated.gif",
    outputFormat: "gif",
    stream,
    buffer,
    size: buffer.length,
    fieldname: "image",
    encoding: "binary",
    destination: "",
    filename: "",
    path: "",
  };
}

const createMockS3 = ({ failKeys = [] }: { failKeys?: string[] } = {}) => {
  const uploads: Params[] = [];
  const deletedObjects: DeleteObjectCommandInput[] = [];

  return {
    uploads,
    deletedObjects,
    s3: {
      upload(params: Params) {
        uploads.push(params);
        return new Promise((resolve, reject) => {
          const chunks: Buffer[] = [];

          params.Body.on("data", (chunk: Buffer) => {
            chunks.push(chunk);
          });
          params.Body.on("error", reject);
          params.Body.on("end", () => {
            if (failKeys.includes(params.Key)) {
              reject(new Error(`upload failed for ${params.Key}`));
            } else {
              resolve({
                Bucket: params.Bucket,
                Key: params.Key,
                Location: `https://example.com/${params.Key}`,
                uploadedBody: Buffer.concat(chunks).toString("utf8"),
              });
            }
          });
        });
      },
      send(command: DeleteObjectCommand) {
        deletedObjects.push(command.input);
        return Promise.resolve();
      },
    },
  };
};

test("multerSharpS3Compat honors file.outputFormat over the default format", async () => {
  const requestedFormats: string[] = [];
  const { s3, uploads } = createMockS3();

  const multerSharpS3Compat = loadMulterSharpS3Compat({
    mockSharp: createMockSharp(requestedFormats),
    mockMimeTypes: {
      contentType(format) {
        return `image/${format}`;
      },
    },
  });

  const storage = multerSharpS3Compat({
    s3,
    Bucket: "images",
    toFormat: "png",
    Key: "animated.gif",
  });

  const file = gifUpload();
  const result = await new Promise((resolve, reject) => {
    storage._handleFile({} as Request, file, (error, value) => {
      if (error) {
        reject(error);
      } else {
        resolve(value);
      }
    });
  });

  assert.deepEqual(requestedFormats, ["gif"]);
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].ContentType, "image/gif");
  assert.partialDeepStrictEqual(result, {
    default: { ContentType: "image/gif" },
    mimetype: "image/gif",
  });
});

test("multerSharpS3Compat rolls back earlier variants when a later upload fails", async () => {
  const requestedFormats: string[] = [];
  const failingKey = "up/animated-large-2.gif";
  const { s3, deletedObjects } = createMockS3({ failKeys: [failingKey] });

  const multerSharpS3Compat = loadMulterSharpS3Compat({
    mockSharp: createMockSharp(requestedFormats),
    mockMimeTypes: {
      contentType(format) {
        return `image/${format}`;
      },
    },
  });

  const storage = multerSharpS3Compat({
    s3,
    Bucket: "images",
    toFormat: "png",
    Key: "animated.gif",
    multiple: true,
    resize: [
      { suffix: "-small-1", directory: "up" },
      { suffix: "-large-2", directory: "up" },
    ],
  });

  const file = gifUpload();
  const error = await new Promise((resolve) => {
    storage._handleFile({} as Request, file, (uploadError) => {
      resolve(uploadError);
    });
  });

  assert.ok(error instanceof Error);
  assert.match(error.message, /upload failed/);
  assert.deepEqual(requestedFormats, ["gif", "gif"]);
  assert.deepEqual(deletedObjects, [
    {
      Bucket: "images",
      Key: "up/animated-small-1.gif",
    },
  ]);
});

test("_removeFile deletes every uploaded variant in a multi-variant upload", async () => {
  const { s3, deletedObjects } = createMockS3();

  const multerSharpS3Compat = loadMulterSharpS3Compat({
    mockSharp: createMockSharp([]),
    mockMimeTypes: {
      contentType(format) {
        return `image/${format}`;
      },
    },
  });

  const storage = multerSharpS3Compat({
    s3,
    Bucket: "images",
    Key: "animated.gif",
  });

  await new Promise<void>((resolve, reject) => {
    storage._removeFile(
      {} as Request,
      {
        default: { Bucket: "images", Key: "up/a.gif" },
        "-small-1": { Bucket: "images", Key: "up/a-small.gif" },
        mimetype: "image/gif",
      } as unknown as Express.Multer.File,
      (error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      },
    );
  });

  assert.deepEqual(deletedObjects, [
    { Bucket: "images", Key: "up/a.gif" },
    { Bucket: "images", Key: "up/a-small.gif" },
  ]);
});
