import _ from "lodash";
import multer from "multer";
import s3multer from "multer-s3";
import { createS3Client } from "../../utils/awsS3Client.js";

export const s3 = createS3Client({
  endpoint: process.env.S3_ENDPOINT || undefined,
  region:
    process.env.S3_REGION ||
    (process.env.S3_ENDPOINT ? undefined : "us-east-1"),
});

export const upload = multer({
  storage: s3multer({
    s3,
    bucket: process.env.S3_BUCKET!,
    acl: "public-read",
    contentType: s3multer.AUTO_CONTENT_TYPE,
    key: function (_req, file, cb) {
      cb(null, Date.now() + "_" + file.originalname);
    },
  }),
});

export const uploadDox = multer({});
