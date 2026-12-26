import type { YpRequest } from "../../httpTypes.js";
import type { Post } from "../../models/instances.js";
import type { PostData, PublicPostData } from "../../models/documents.js";
import { getFingerprintDataFromBody } from "../../utils/fingerprint_data.js";
import log from "../../utils/loggerTs.js";

const optional = (value: string | undefined) =>
  value && value != "" ? value : null;

function privateFields(req: YpRequest, post: Post): PostData {
  const body = req.body;
  const data: PostData = post.data
    ? { ...post.data }
    : {
        ...getFingerprintDataFromBody(body, "post"),
        originalQueryString: body.originalQueryString,
        userLocale: body.userLocale,
        userAutoTranslate: body.userAutoTranslate,
        referrer: body.referrer,
        url: body.url,
        screen_width: body.screen_width,
      };
  if (body.publicPrivateData) {
    try {
      data.publicPrivateData = JSON.parse(body.publicPrivateData);
    } catch (error) {
      log.error("Could not parse publicPrivateData", { error });
    }
  }
  data.contact ??= {};
  data.attachment ??= {};
  // The client form uses "contacTelephone" as the field name.
  if (body.contactName || body.contactEmail || body.contacTelephone) {
    data.contact = {
      ...data.contact,
      name: optional(body.contactName),
      email: optional(body.contactEmail),
      telephone: optional(body.contacTelephone),
      address: optional(body.contactAddress),
    };
  }
  if (optional(body.uploadedDocumentUrl)) {
    data.attachment = {
      ...data.attachment,
      url: body.uploadedDocumentUrl,
      filename: optional(body.uploadedDocumentFilename),
    };
  }
  if (body.deleteAttachment) data.attachment = {};
  return data;
}

function publicFields(req: YpRequest, post: Post): PublicPostData {
  const body = req.body;
  const data = { ...post.public_data };
  if (body.tags) data.tags = body.tags;
  if (body.displayUserNameWithIdea) data.displayUserNameWithIdea = true;
  else if (data.displayUserNameWithIdea === true)
    data.displayUserNameWithIdea = false;
  if (body.structuredAnswers && body.structuredAnswers != "")
    data.structuredAnswers = body.structuredAnswers;
  if (body.structuredAnswersJson && body.structuredAnswersJson != "") {
    try {
      data.structuredAnswersJson = JSON.parse(body.structuredAnswersJson);
    } catch (error) {
      log.error("Could not parse structured post answers", { error });
    }
  }
  return data;
}

export function applyPostForm(req: YpRequest, post: Post) {
  const body = req.body;
  post.name = body.name;
  post.description = post.isNewRecord
    ? body.description || ""
    : body.description;
  post.category_id = body.categoryId != "" ? body.categoryId : null;
  post.location =
    body.location && body.location != "" ? JSON.parse(body.location) : null;
  post.cover_media_type = body.coverMediaType;
  post.data = privateFields(req, post);
  post.public_data = publicFields(req, post);
}
