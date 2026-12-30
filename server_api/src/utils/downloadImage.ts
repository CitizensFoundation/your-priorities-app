import axios from "axios";

export async function downloadImage(url: string) {
  const source = new URL(url);
  if (!["http:", "https:"].includes(source.protocol))
    throw new Error("Unsupported image protocol");
  const response = await axios.get<Buffer>(source.href, {
    responseType: "arraybuffer",
    timeout: 20000,
    maxRedirects: 5,
    maxContentLength: 20 * 1024 * 1024,
  });
  const type = String(response.headers["content-type"] ?? "")
    .toLowerCase()
    .split(";")[0]
    .trim();
  const binaryImage =
    type === "application/octet-stream" &&
    /\.(gif|jpe?g|png|webp)$/i.test(source.pathname);
  if (type && !type.startsWith("image/") && !binaryImage)
    throw new Error("Unexpected image content type");
  if (!response.data.length) throw new Error("Empty image");
  return response.data;
}
