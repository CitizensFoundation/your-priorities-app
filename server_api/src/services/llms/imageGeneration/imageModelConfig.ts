import type {
  YpAiGenerateImageTypes,
  YpImageGenerationOptions,
} from "./iImageGenerator.js";

interface ImageProfile {
  imageProvider: YpAiGenerateImageProvider;
  imageModel: string;
  imageSize: string;
  imageQuality: YpAiGenerateImageQuality;
  imageType: YpAiGenerateImageTypes;
  generationContexts: YpAiImageGenerationContext[];
}

interface NormalizedOptions extends YpImageGenerationOptions {
  imageProvider: YpAiGenerateImageProvider;
  imageModel: string;
  error?: never;
}

const defaultOpenAiImageModel = "gpt-image-2.5-flare";
const defaultImagenImageModel = "imagen-4.0-generate-001";
const defaultGptImage2LandscapeSize = "2048x1152";
const defaultAoiIconProfileName = "aoiIcon";
const defaultRegularAiImageProfileName = "regularAiImage";

const imageProviders: YpAiGenerateImageProvider[] = [
  "openai",
  "azureOpenai",
  "flux",
  "imagen",
];
const openAiGptImageModels = [
  "gpt-image-2.5-flare",
  "gpt-image-2.5-sunburst",
  "gpt-image-2",
  "gpt-image-1.5",
  "gpt-image-1-mini",
];
// DALL-E is retired on OpenAI; Azure uses its own configured deployment.
const openAiDalleImageModels: string[] = [];
const openAiCustomSizeImageModels = [
  "gpt-image-2.5-flare",
  "gpt-image-2.5-sunburst",
  "gpt-image-2",
];
const openAiGptImageQualities = ["auto", "low", "medium", "high"];
const openAiGptImage25Qualities = [...openAiGptImageQualities, "xhigh", "max"];
const openAiDalleImageQualities = ["standard", "hd"];
const openAiLegacyGptImageSizes = [
  "auto",
  "1024x1024",
  "1536x1024",
  "1024x1536",
];
const openAiDalleImageSizes = ["1024x1024", "1792x1024", "1024x1792"];
const imagenImageModels = [
  "imagen-4.0-generate-001",
  "imagen-4.0-fast-generate-001",
  "imagen-4.0-ultra-generate-001",
  "imagen-3.0-generate-002",
  "imagen-3.0-generate-001",
  "imagen-3.0-fast-generate-001",
];
const imagenAspectRatios = ["1:1", "3:4", "4:3", "9:16", "16:9"];
const imagenResolutionAspectRatios: Record<string, string> = {
  "1024x1024": "1:1",
  "2048x2048": "1:1",
  "896x1280": "3:4",
  "1792x2560": "3:4",
  "1280x896": "4:3",
  "2560x1792": "4:3",
  "768x1408": "9:16",
  "1536x2816": "9:16",
  "1408x768": "16:9",
  "2816x1536": "16:9",
};
const supportedAspectRatioSizes = [
  "1:1",
  "16:9",
  "9:16",
  "4:3",
  "3:4",
  "3:2",
  "2:3",
  "4:5",
  "5:4",
  "21:9",
  "9:21",
];

const imageGenerationProfiles: Record<
  YpAiImageGenerationProfile,
  ImageProfile
> = {
  [defaultAoiIconProfileName]: {
    imageProvider: "openai",
    imageModel: defaultOpenAiImageModel,
    imageSize: "1024x1024",
    imageQuality: "low",
    imageType: "icon",
    generationContexts: ["aoiIconPublic", "aoiIconAdmin"],
  },
  [defaultRegularAiImageProfileName]: {
    imageProvider: "openai",
    imageModel: defaultOpenAiImageModel,
    imageSize: defaultGptImage2LandscapeSize,
    imageQuality: "medium",
    imageType: "logo",
    generationContexts: ["regularAiImage"],
  },
};

const uniqueDefined = (values: (string | undefined)[]) => [
  ...new Set(values.filter((value): value is string => !!value)),
];
const parsePixelSize = (imageSize: string) => {
  const match = /^(\d+)x(\d+)$/.exec(imageSize || "");
  if (!match) return undefined;
  return {
    width: Number(match[1]),
    height: Number(match[2]),
  };
};
const greatestCommonDivisor = (a: number, b: number): number =>
  b === 0 ? a : greatestCommonDivisor(b, a % b);
const getAspectRatioForImageSize = (imageSize?: string) => {
  if (!imageSize) return undefined;
  if (imagenResolutionAspectRatios[imageSize]) {
    return imagenResolutionAspectRatios[imageSize];
  }
  if (supportedAspectRatioSizes.includes(imageSize)) return imageSize;

  const parsedSize = parsePixelSize(imageSize);
  if (!parsedSize) return undefined;

  const divisor = greatestCommonDivisor(parsedSize.width, parsedSize.height);
  return `${parsedSize.width / divisor}:${parsedSize.height / divisor}`;
};

const isValidGptImage2Size = (imageSize: string) => {
  if (imageSize === "auto") return true;
  const parsedSize = parsePixelSize(imageSize);
  if (!parsedSize) return false;

  const { width, height } = parsedSize;
  const longEdge = Math.max(width, height);
  const shortEdge = Math.min(width, height);
  const totalPixels = width * height;

  return (
    width > 0 &&
    height > 0 &&
    longEdge <= 3840 &&
    width % 16 === 0 &&
    height % 16 === 0 &&
    longEdge / shortEdge <= 3 &&
    totalPixels >= 655360 &&
    totalPixels <= 8294400
  );
};

const isValidAspectRatioSize = (imageSize: string) =>
  supportedAspectRatioSizes.includes(imageSize) ||
  Boolean(parsePixelSize(imageSize));
const isValidImagenImageSize = (imageSize: string) => {
  const aspectRatio = getAspectRatioForImageSize(imageSize);
  return Boolean(aspectRatio && imagenAspectRatios.includes(aspectRatio));
};

const getAllowedImageModels = (imageProvider: YpAiGenerateImageProvider) => {
  switch (imageProvider) {
    case "openai":
      return [...openAiGptImageModels, ...openAiDalleImageModels];
    case "azureOpenai":
      return uniqueDefined([
        process.env.AZURE_OPENAI_API_DALLE_DEPLOYMENT_NAME,
      ]);
    case "flux":
      return uniqueDefined([process.env.FLUX_PRO_MODEL_NAME]);
    case "imagen":
      return imagenImageModels;
    default:
      return [];
  }
};

function getDefaultImageModelForProvider(
  imageProvider: "openai" | "imagen",
): string;
function getDefaultImageModelForProvider(
  imageProvider: YpAiGenerateImageProvider,
): string | undefined;
function getDefaultImageModelForProvider(
  imageProvider: YpAiGenerateImageProvider,
) {
  switch (imageProvider) {
    case "openai":
      return process.env.OPENAI_IMAGE_MODEL_NAME || defaultOpenAiImageModel;
    case "azureOpenai":
      return process.env.AZURE_OPENAI_API_DALLE_DEPLOYMENT_NAME;
    case "flux":
      return process.env.FLUX_PRO_MODEL_NAME;
    case "imagen":
      return defaultImagenImageModel;
    default:
      return undefined;
  }
}

const getDefaultImageSizeForOptions = (
  imageProvider: YpAiGenerateImageProvider,
  imageModel: string,
  imageType: YpAiGenerateImageTypes,
) => {
  if (
    imageProvider === "openai" &&
    openAiCustomSizeImageModels.includes(imageModel)
  ) {
    return imageType === "icon" ? "1024x1024" : defaultGptImage2LandscapeSize;
  }

  if (imageProvider === "openai" && openAiGptImageModels.includes(imageModel)) {
    return imageType === "icon" ? "1024x1024" : "1536x1024";
  }

  if (
    (imageProvider === "openai" &&
      openAiDalleImageModels.includes(imageModel)) ||
    imageProvider === "azureOpenai"
  ) {
    return imageType === "icon" ? "1024x1024" : "1792x1024";
  }

  return undefined;
};

const getDefaultImageQualityForOptions = (
  imageProvider: YpAiGenerateImageProvider,
  imageModel: string,
) => {
  if (imageProvider === "openai" && openAiGptImageModels.includes(imageModel)) {
    return "medium";
  }

  if (
    (imageProvider === "openai" &&
      openAiDalleImageModels.includes(imageModel)) ||
    imageProvider === "azureOpenai"
  ) {
    return "standard";
  }

  return undefined;
};

const validateImageSize = (
  imageProvider: YpAiGenerateImageProvider,
  imageModel: string,
  imageSize?: string,
) => {
  if (!imageSize) return undefined;

  if (
    imageProvider === "openai" &&
    openAiCustomSizeImageModels.includes(imageModel)
  ) {
    return isValidGptImage2Size(imageSize)
      ? undefined
      : `Unsupported image size for ${imageModel}: ${imageSize}`;
  }

  if (imageProvider === "openai" && openAiGptImageModels.includes(imageModel)) {
    return openAiLegacyGptImageSizes.includes(imageSize)
      ? undefined
      : `Unsupported image size for ${imageModel}: ${imageSize}`;
  }

  if (
    (imageProvider === "openai" &&
      openAiDalleImageModels.includes(imageModel)) ||
    imageProvider === "azureOpenai"
  ) {
    return openAiDalleImageSizes.includes(imageSize)
      ? undefined
      : `Unsupported image size for ${imageModel}: ${imageSize}`;
  }

  if (imageProvider === "flux" || imageProvider === "imagen") {
    const isValidSize =
      imageProvider === "imagen"
        ? isValidImagenImageSize(imageSize)
        : isValidAspectRatioSize(imageSize);
    return isValidSize
      ? undefined
      : `Unsupported image size for ${imageProvider}: ${imageSize}`;
  }

  return undefined;
};

const validateImageQuality = (
  imageProvider: YpAiGenerateImageProvider,
  imageModel: string,
  imageQuality?: string,
) => {
  if (!imageQuality) return undefined;

  if (imageProvider === "openai" && openAiGptImageModels.includes(imageModel)) {
    const qualities = imageModel.startsWith("gpt-image-2.5-")
      ? openAiGptImage25Qualities
      : openAiGptImageQualities;
    return qualities.includes(imageQuality)
      ? undefined
      : `Unsupported image quality for ${imageModel}: ${imageQuality}`;
  }

  if (
    (imageProvider === "openai" &&
      openAiDalleImageModels.includes(imageModel)) ||
    imageProvider === "azureOpenai"
  ) {
    return openAiDalleImageQualities.includes(imageQuality)
      ? undefined
      : `Unsupported image quality for ${imageModel}: ${imageQuality}`;
  }

  return `Image quality is not supported for ${imageProvider}`;
};

const normalizeImageGenerationOptions = (
  imageProvider?: YpAiGenerateImageProvider,
  imageModel?: string,
  imageSize?: string,
  imageQuality?: string,
): NormalizedOptions | { error: string } => {
  const normalizedProvider = imageProvider || "openai";

  if (!imageProviders.includes(normalizedProvider)) {
    return {
      error: `Unsupported image provider: ${normalizedProvider}`,
    };
  }

  const normalizedModel =
    imageModel || getDefaultImageModelForProvider(normalizedProvider);
  if (!normalizedModel) {
    return {
      error: `No image model is configured for provider: ${normalizedProvider}`,
    };
  }

  const allowedModels = getAllowedImageModels(normalizedProvider);
  if (!allowedModels.includes(normalizedModel)) {
    return {
      error: `Unsupported image model for ${normalizedProvider}: ${normalizedModel}`,
    };
  }

  const imageSizeError = validateImageSize(
    normalizedProvider,
    normalizedModel,
    imageSize,
  );
  if (imageSizeError) {
    return { error: imageSizeError };
  }

  const imageQualityError = validateImageQuality(
    normalizedProvider,
    normalizedModel,
    imageQuality,
  );
  if (imageQualityError) {
    return { error: imageQualityError };
  }

  return {
    imageProvider: normalizedProvider,
    imageModel: normalizedModel,
    ...(imageSize ? { imageSize } : {}),
    ...(imageQuality ? { imageQuality } : {}),
  };
};

const getDefaultImageGenerationProfileName = (
  generationContext: YpAiImageGenerationContext,
) => {
  switch (generationContext) {
    case "aoiIconPublic":
    case "aoiIconAdmin":
      return defaultAoiIconProfileName;
    case "regularAiImage":
      return defaultRegularAiImageProfileName;
    default:
      return undefined;
  }
};

const isImageProfile = (name: string): name is YpAiImageGenerationProfile =>
  Object.hasOwn(imageGenerationProfiles, name);

const normalizeImageGenerationProfileOptions = (
  imageGenerationProfile: string | undefined,
  generationContext: YpAiImageGenerationContext,
  imageType?: YpAiGenerateImageTypes,
):
  | (NormalizedOptions & {
      imageQuality: YpAiGenerateImageQuality;
      imageGenerationProfile: YpAiImageGenerationProfile;
    })
  | { error: string } => {
  const profileName =
    imageGenerationProfile ||
    getDefaultImageGenerationProfileName(generationContext);
  if (!profileName || !isImageProfile(profileName)) {
    return {
      error: `Unsupported image generation profile: ${profileName}`,
    };
  }

  const profile = imageGenerationProfiles[profileName];
  if (!profile.generationContexts.includes(generationContext)) {
    return {
      error: `Image generation profile ${profileName} is not allowed for ${generationContext}`,
    };
  }

  if (imageType && imageType !== profile.imageType) {
    return {
      error: `Image generation profile ${profileName} only supports ${profile.imageType} images`,
    };
  }

  const imageModel =
    (profile.imageProvider === "openai" &&
      process.env.OPENAI_IMAGE_MODEL_NAME) ||
    profile.imageModel;
  const imageSize = validateImageSize(
    profile.imageProvider,
    imageModel,
    profile.imageSize,
  )
    ? getDefaultImageSizeForOptions(
        profile.imageProvider,
        imageModel,
        profile.imageType,
      )
    : profile.imageSize;

  const options = normalizeImageGenerationOptions(
    profile.imageProvider,
    imageModel,
    imageSize,
    profile.imageQuality,
  );

  if (options.error !== undefined) return options;

  return {
    ...options,
    imageQuality: profile.imageQuality,
    imageGenerationProfile: profileName,
  };
};

const isOpenAiGptImageModel = (imageModel: string) =>
  openAiGptImageModels.includes(imageModel);
const isOpenAiDalleImageModel = (imageModel: string) =>
  openAiDalleImageModels.includes(imageModel);

export {
  defaultOpenAiImageModel,
  defaultImagenImageModel,
  defaultGptImage2LandscapeSize,
  defaultAoiIconProfileName,
  defaultRegularAiImageProfileName,
  imageProviders,
  imageGenerationProfiles,
  openAiGptImageModels,
  openAiDalleImageModels,
  imagenImageModels,
  imagenAspectRatios,
  imagenResolutionAspectRatios,
  openAiGptImageQualities,
  openAiDalleImageQualities,
  openAiLegacyGptImageSizes,
  openAiDalleImageSizes,
  getAspectRatioForImageSize,
  getAllowedImageModels,
  getDefaultImageGenerationProfileName,
  getDefaultImageModelForProvider,
  getDefaultImageSizeForOptions,
  getDefaultImageQualityForOptions,
  isOpenAiGptImageModel,
  isOpenAiDalleImageModel,
  normalizeImageGenerationOptions,
  normalizeImageGenerationProfileOptions,
};
