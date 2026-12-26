import { randomBytes } from "node:crypto";
import multer from "multer";
import models from "../../models/index.cjs";
import type { ApiHandler } from "../../httpTypes.js";
import log from "../../utils/loggerTs.js";
import { createS3ClientForBucket } from "../../utils/awsS3Client.js";
import s3Storage from "../../utils/multerSharpS3Compat.js";
import { completed } from "../../utils/callback.js";

const allowedTypes = [
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/gif",
  "image/webp",
  "image/tiff",
  "image/svg+xml",
];

export class ImageUploadController {
  static async storage(itemType: unknown): Promise<multer.StorageEngine> {
    const s3 = await createS3ClientForBucket(process.env.S3_BUCKET, {
      endpoint: process.env.S3_ENDPOINT || null,
      forcePathStyle: process.env.MINIO_ROOT_USER ? true : undefined,
      region: process.env.S3_REGION,
    });
    return s3Storage({
      Key: (_req, file, done) => {
        file.outputFormat = file.originalname.toLowerCase().endsWith(".gif")
          ? "gif"
          : "png";
        done(null, randomBytes(16).toString("hex") + "." + file.outputFormat);
      },
      s3,
      Bucket: process.env.S3_BUCKET,
      multiple: true,
      resize: models.Image.getSharpVersions(itemType),
      toFormat: "png",
    });
  }

  static readonly upload: ApiHandler = async (req, res) => {
    if (!req.user) return res.sendStatus(401);
    let storage: multer.StorageEngine;
    try {
      storage = await ImageUploadController.storage(req.query.itemType);
    } catch (error) {
      log.error("Image storage unavailable", { error });
      return res.status(500).json({ error: "Image storage unavailable" });
    }
    const upload = multer({
      storage,
      limits: { fileSize: 50 * 1024 * 1024 },
      fileFilter(_req, file, cb) {
        if (!allowedTypes.includes(file.mimetype.toLowerCase()))
          return cb(
            new Error(
              "Unsupported file type: " +
                file.mimetype +
                ". Allowed: " +
                allowedTypes.join(", "),
            ),
          );
        cb(null, true);
      },
    });
    try {
      await completed((done) => upload.single("file")(req, res, done));
    } catch (error) {
      return res
        .status(400)
        .json({
          error: error instanceof Error ? error.message : "Invalid image",
        });
    }
    const file = req.file;
    if (!file) return res.status(400).json({ error: "Missing image" });
    try {
      const formats = JSON.stringify(
        models.Image.createFormatsFromSharpFile(file),
      );
      const image = await models.Image.create({
        user_id: req.user.id,
        s3_bucket_name: process.env.S3_BUCKET,
        original_filename: file.originalname,
        formats,
        user_agent: req.useragent?.source,
        ip_address: req.clientIp,
      });
      res.send(image);
    } catch (error) {
      log.error("Could not save image", { error });
      try {
        await completed((done) => storage._removeFile(req, file, done));
      } catch (cleanupError) {
        log.error("Image upload cleanup failed", { cleanupError });
      }
      res.status(500).json({ error: "Failed to save image record" });
    }
  };
}
