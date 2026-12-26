import log from "../../utils/loggerTs.js";
import { type ApiHandler } from "../../httpTypes.js";
import { getPresignedPutObjectUrlForBucket } from "../../utils/awsS3Client.js";
import managerModule from "../../services/engine/analytics/manager.cjs";
const { convertDocxSurveyToJson } = managerModule;

export class GroupAttachmentsController {
  static readonly signAttachment: ApiHandler = function (req, res) {
    const accelEndPoint =
      process.env.S3_ACCELERATED_ENDPOINT ||
      process.env.S3_ENDPOINT ||
      "s3.amazonaws.com";
    const signedUrlExpireSeconds = 60 * 60;
    const bucketName = process.env.S3_ATTACHMENTS_BUCKET;

    //  const contentType = req.body.contentType ? req.body.contentType : 'application/octet-stream';

    const contentType = req.body.contentType
      ? req.body.contentType
      : "application/octet-stream";

    const randomCode = Math.random().toString(36).substring(2, 9);
    const fileKey = randomCode + "/" + req.body.filename;

    if (!bucketName) return res.sendStatus(500);
    const s3Params: Parameters<typeof getPresignedPutObjectUrlForBucket>[0] = {
      Bucket: bucketName,
      Key: fileKey,
      Expires: signedUrlExpireSeconds,
      ACL: process.env.S3_FORCE_PATH_STYLE ? undefined : "public-read",
      ContentType: contentType,
    };

    getPresignedPutObjectUrlForBucket(s3Params, {
      endpoint: accelEndPoint,
      useAccelerateEndpoint: process.env.S3_ACCELERATED_ENDPOINT != null,
      region: process.env.S3_REGION,
      defaultRegion: "eu-west-1",
      forcePathStyle: process.env.S3_FORCE_PATH_STYLE ? true : false,
    })
      .then((url) => {
        res.send({ presignedUrl: url });
      })
      .catch((error) => {
        log.error("Error getting presigned attachment url from AWS S3", {
          error,
        });
        res.sendStatus(500);
      });
  };

  static readonly uploadDocument: ApiHandler = function (req, res) {
    if (!req.file || !("location" in req.file)) return res.sendStatus(400);
    res.send({ filename: req.file.originalname, url: req.file.location });
  };

  static readonly convertSurvey: ApiHandler = function (req, res) {
    if (!req.file) return res.sendStatus(400);
    const formData = {
      file: {
        value: req.file.buffer,
        options: {
          filename: req.file.originalname,
        },
      },
    };
    convertDocxSurveyToJson(
      formData,
      (error: unknown, results?: { body?: string }) => {
        if (error) {
          log.error("Error in converting DOCX to JSON", { error });
          res.sendStatus(500);
        } else {
          if (results?.body) {
            res.send({ jsonContent: JSON.parse(results.body) });
          } else {
            res.sendStatus(500);
          }
        }
      },
    );
  };
}
