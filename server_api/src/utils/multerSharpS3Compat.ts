import crypto from "node:crypto";
import fs from "node:fs";
import sharp, { type FormatEnum, type ResizeOptions } from "sharp";
import mime from "mime-types";
import os from "node:os";
import path from "node:path";
import { PassThrough, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  DeleteObjectCommand,
  type PutObjectCommandInput,
  type S3Client,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import type { Request } from "express";
import type { StorageEngine } from "multer";

type OutputFormat = keyof FormatEnum | "avif";
type UploadFile = Express.Multer.File & { outputFormat?: OutputFormat };
type ObjectKey = { Bucket: string; Key: string };
type UploadParams = PutObjectCommandInput & ObjectKey;

export interface ImageVariant {
  width?: number;
  height?: number;
  suffix?: string;
  directory?: string;
  options?: ResizeOptions;
}

interface StorageOptions extends Omit<PutObjectCommandInput, "Key" | "Body"> {
  s3: S3Client;
  multiple?: boolean;
  resize?: ImageVariant | ImageVariant[];
  toFormat?: OutputFormat;
  Key:
    | string
    | ((
        req: Request,
        file: UploadFile,
        cb: (error: Error | null, key?: string) => void,
      ) => void);
}

const defaults = { sharp, mime, Upload };
type Dependencies = typeof defaults;

const buildVariantKey = (baseKey: string, size: ImageVariant) => {
  const suffix = size?.suffix || "";
  const directory = size?.directory;
  const dotIndex = baseKey.lastIndexOf(".");

  let variantKey;
  if (suffix && dotIndex > -1) {
    variantKey = `${baseKey.slice(0, dotIndex)}${suffix}${baseKey.slice(
      dotIndex,
    )}`;
  } else if (suffix) {
    variantKey = `${baseKey}${suffix}`;
  } else {
    variantKey = baseKey;
  }

  return directory ? `${directory}/${variantKey}` : variantKey;
};

const createTempUploadPath = (originalName: string) => {
  const extension = path.extname(originalName || "");
  const randomSuffix = crypto.randomBytes(6).toString("hex");

  return path.join(
    os.tmpdir(),
    `multer-sharp-s3-${process.pid}-${Date.now()}-${randomSuffix}${extension}`,
  );
};

const getUploadedObjects = (file: UploadFile) => {
  const uploads: ObjectKey[] = [];
  const seen = new Set();

  const addUpload = (value: unknown) => {
    if (
      !value ||
      typeof value !== "object" ||
      !("Bucket" in value) ||
      typeof value.Bucket !== "string" ||
      !value.Bucket ||
      !("Key" in value) ||
      typeof value.Key !== "string" ||
      !value.Key
    ) {
      return;
    }

    const key = `${value.Bucket}/${value.Key}`;
    if (!seen.has(key)) {
      seen.add(key);
      uploads.push({ Bucket: value.Bucket, Key: value.Key });
    }
  };

  addUpload(file);
  Object.values(file || {}).forEach(addUpload);

  return uploads;
};

class MulterSharpS3Compat implements StorageEngine {
  private readonly opts: StorageOptions & { Bucket: string };

  constructor(
    options: StorageOptions,
    private readonly dependencies: Dependencies,
  ) {
    if (!options?.s3) {
      throw new Error("You have to specify s3 for AWS S3 to work.");
    }

    if (!options?.Bucket) {
      throw new Error("You have to specify Bucket for AWS S3 to work.");
    }

    this.opts = {
      ACL: (process.env.AWS_ACL || "public-read") as StorageOptions["ACL"],
      multiple: false,
      ...options,
      Bucket: options.Bucket,
    };
  }

  _removeFile(
    _req: Request,
    file: UploadFile,
    cb: Parameters<StorageEngine["_removeFile"]>[2],
  ) {
    const uploads = getUploadedObjects(file);

    if (!uploads.length) {
      cb(null);
      return;
    }

    Promise.allSettled(
      uploads.map(({ Bucket, Key }) =>
        this.opts.s3.send(new DeleteObjectCommand({ Bucket, Key })),
      ),
    )
      .then((results) => {
        const failed = results.find((result) => result.status === "rejected");
        cb(failed ? failed.reason : null);
      })
      .catch(cb);
  }

  _handleFile(
    req: Request,
    file: UploadFile,
    cb: Parameters<StorageEngine["_handleFile"]>[2],
  ) {
    const baseParams = {
      Bucket: this.opts.Bucket,
      ACL: this.opts.ACL,
      CacheControl: this.opts.CacheControl,
      ContentDisposition: this.opts.ContentDisposition,
      ContentType: this.opts.ContentType,
      Metadata: this.opts.Metadata,
      StorageClass: this.opts.StorageClass,
      ServerSideEncryption: this.opts.ServerSideEncryption,
      SSEKMSKeyId: this.opts.SSEKMSKeyId,
    };

    const finalize = async (key: string) => {
      try {
        const params = { ...baseParams, Key: key };
        const result = file.mimetype?.includes("image")
          ? await this._uploadImageVariants(params, file)
          : await this._uploadNonImage(params, file);
        cb(null, JSON.parse(JSON.stringify(result)));
      } catch (error) {
        cb(error);
      }
    };

    if (typeof this.opts.Key === "function") {
      this.opts.Key(req, file, (error, key) => {
        if (error || !key) {
          cb(error ?? new Error("Missing S3 object key"));
        } else {
          finalize(key);
        }
      });
    } else {
      finalize(this.opts.Key);
    }
  }

  private async _deleteUploadedObjects(uploads: ObjectKey[]) {
    if (!uploads.length) {
      return;
    }

    await Promise.allSettled(
      uploads.map(({ Bucket, Key }) =>
        this.opts.s3.send(new DeleteObjectCommand({ Bucket, Key })),
      ),
    );
  }

  private async _uploadStreamToS3(params: UploadParams, readable: Readable) {
    let uploadedSize = 0;
    const body = new PassThrough();
    const upload = new this.dependencies.Upload({
      client: this.opts.s3,
      params: { ...params, Body: body },
    });
    const uploadPromise = upload.done().catch((error) => {
      if (typeof upload.abort === "function") {
        try {
          upload.abort();
        } catch (abortError) {
          // Ignore abort cleanup failures and preserve the original error.
        }
      }
      readable.destroy(error);
      body.destroy(error);
      throw error;
    });

    body.on("data", (chunk) => {
      uploadedSize += chunk.length;
    });

    readable.on("error", (error) => {
      body.destroy(error);
    });

    readable.pipe(body);

    const uploadResult = await uploadPromise;
    return { uploadResult, size: uploadedSize };
  }

  private async _uploadImageVariant(
    tempFilePath: string,
    params: UploadParams,
    file: UploadFile,
    size: ImageVariant,
  ) {
    let transformer = this.dependencies.sharp(tempFilePath, {
      animated: true,
      failOn: "none",
    });
    const outputFormat = file.outputFormat || this.opts.toFormat;

    if (size?.width || size?.height || size?.options) {
      transformer = transformer.resize(size.width, size.height, size.options);
    }

    if (outputFormat) {
      transformer = transformer.toFormat(outputFormat);
    }

    const contentType =
      this.opts.ContentType ||
      this.dependencies.mime.contentType(outputFormat || file.mimetype) ||
      file.mimetype;

    const { uploadResult, size: uploadedSize } = await this._uploadStreamToS3(
      {
        ...params,
        ContentType: contentType,
      },
      transformer,
    );

    return { uploadResult, uploadedSize, contentType };
  }

  private async _uploadImageVariants(params: UploadParams, file: UploadFile) {
    const tempFilePath = createTempUploadPath(file.originalname || params.Key);
    const sizes =
      this.opts.multiple &&
      Array.isArray(this.opts.resize) &&
      this.opts.resize.length
        ? this.opts.resize
        : [Array.isArray(this.opts.resize) ? {} : this.opts.resize || {}];
    const uploads: Record<string, object | string> = {};
    const uploadedObjects: ObjectKey[] = [];

    try {
      await pipeline(file.stream, fs.createWriteStream(tempFilePath));

      for (const size of sizes) {
        const variantKey = buildVariantKey(params.Key, size);
        const { uploadResult, uploadedSize, contentType } =
          await this._uploadImageVariant(
            tempFilePath,
            { ...params, Key: variantKey },
            file,
            size,
          );

        uploadedObjects.push({
          Bucket: uploadResult.Bucket || params.Bucket,
          Key: uploadResult.Key || variantKey,
        });

        uploads[size?.suffix || "default"] = {
          ACL: this.opts.ACL,
          ContentDisposition: this.opts.ContentDisposition,
          StorageClass: this.opts.StorageClass,
          ServerSideEncryption: this.opts.ServerSideEncryption,
          Metadata: this.opts.Metadata,
          ...uploadResult,
          Bucket: uploadResult.Bucket || params.Bucket,
          Key: uploadResult.Key || variantKey,
          size: uploadedSize,
          ContentType: contentType,
        };
      }

      uploads.mimetype =
        this.opts.ContentType ||
        this.dependencies.mime.contentType(
          file.outputFormat || this.opts.toFormat || "png",
        ) ||
        file.mimetype;

      return uploads;
    } catch (error) {
      await this._deleteUploadedObjects(uploadedObjects);
      throw error;
    } finally {
      await fs.promises.unlink(tempFilePath).catch(() => {});
    }
  }

  private async _uploadNonImage(params: UploadParams, file: UploadFile) {
    const contentType = params.ContentType || file.mimetype;
    const { uploadResult, size } = await this._uploadStreamToS3(
      {
        ...params,
        ContentType: contentType,
      },
      file.stream,
    );

    return {
      size,
      ACL: this.opts.ACL,
      ContentDisposition: this.opts.ContentDisposition,
      StorageClass: this.opts.StorageClass,
      ServerSideEncryption: this.opts.ServerSideEncryption,
      Metadata: this.opts.Metadata,
      ContentType: contentType,
      mimetype: contentType,
      ...uploadResult,
    };
  }
}

export default function multerSharpS3Compat(
  options: StorageOptions,
  dependencies = defaults,
) {
  return new MulterSharpS3Compat(options, dependencies);
}
