const crypto = require("crypto");

const sha256 = (value) =>
  crypto.createHash("sha256").update(String(value)).digest();

// Compares the request's x-api-key header with the configured agents-fabric
// key in constant time. Hashing both sides first gives timingSafeEqual
// equal-length buffers, so the key length is not leaked either.
const hasValidAgentsFabricApiKey = (req) => {
  const expected = process.env.PS_TEMP_AGENTS_FABRIC_GROUP_API_KEY;
  const provided = req.headers["x-api-key"];
  if (!expected || typeof provided !== "string") return false;
  return crypto.timingSafeEqual(sha256(provided), sha256(expected));
};

module.exports = { hasValidAgentsFabricApiKey };
