import { createWriteStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import axios from "axios";
import { createS3ClientForBucket } from "../../../utils/awsS3Client.js";
import type { Audio, Video } from "../../../models/instances.js";

export type FlacSource = { bucket: string; key: string } | { url: string };
export class FlacUnavailable extends Error {}
function flac(value: string) {
  return value.replace(/\.[^/.?#]+(?=[?#]|$)/, ".flac");
}
export function flacSource({
  meta,
  formats,
}: Pick<Audio | Video, "meta" | "formats">): FlacSource {
  if (meta?.publicBucket && meta.fileKey)
    return { bucket: meta.publicBucket, key: flac(meta.fileKey) };
  if (!formats?.[0]) throw new FlacUnavailable("Missing audio source");
  return { url: flac(formats[0]) };
}

async function download(source: FlacSource, file: string) {
  const stream = () => createWriteStream(file, { flags: "wx", mode: 0o600 });
  if ("bucket" in source) {
    const client = await createS3ClientForBucket(source.bucket);
    try {
      const { Body } = await client.send(
        new GetObjectCommand({ Bucket: source.bucket, Key: source.key }),
      );
      if (!(Body instanceof Readable)) throw new Error("No audio stream");
      await pipeline(Body, stream());
    } finally {
      client.destroy();
    }
  } else {
    const url = new URL(source.url);
    if (!["https:", "http:"].includes(url.protocol))
      throw new Error("Unknown audio protocol");
    const { data } = await axios.get<Readable>(url.href, {
      responseType: "stream",
      maxRedirects: 5,
      timeout: 30000,
    });
    await pipeline(data, stream());
  }
  if (!(await stat(file)).size) throw new Error("Empty audio file");
}

export async function withFlacFile<T>(
  source: FlacSource,
  consume: (file: string) => Promise<T>,
) {
  const dir = await mkdtemp(join(tmpdir(), "yp-flac-"));
  try {
    const file = join(dir, "speech.flac");
    try {
      await download(source, file);
    } catch (cause) {
      throw new FlacUnavailable("Could not download file", { cause });
    }
    return await consume(file);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
