const INVALID_FINGERPRINT_VALUES = new Set(["", "undefined", "null"]);

const normalizeFingerprintValue = (value: unknown) => {
  if (value === undefined || value === null) {
    return undefined;
  }

  const normalizedValue = String(value).trim();

  if (INVALID_FINGERPRINT_VALUES.has(normalizedValue.toLowerCase())) {
    return undefined;
  }

  return normalizedValue;
};

const normalizeFingerprintConfidence = (value: unknown) => {
  const normalizedValue = normalizeFingerprintValue(value);
  const parsedValue = Number(normalizedValue);

  return Number.isFinite(parsedValue) ? parsedValue : 0;
};

const getFingerprintDataFromBody = (
  body: Record<string, unknown> | null | undefined,
  prefix: string,
) => {
  const requestBody = body || {};
  const baseId = normalizeFingerprintValue(requestBody[`${prefix}BaseId`]);
  const valCode = normalizeFingerprintValue(requestBody[`${prefix}ValCode`]);
  const confidence = normalizeFingerprintConfidence(
    requestBody[`${prefix}Conf`],
  );

  return {
    browserId: baseId || valCode,
    browserFingerprint: valCode,
    browserFingerprintConfidence: confidence,
  };
};

export { getFingerprintDataFromBody, normalizeFingerprintValue };
