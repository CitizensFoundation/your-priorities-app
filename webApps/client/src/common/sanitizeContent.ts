import createDOMPurify from "dompurify";

// Keep sanitizer hooks local to the client even when embedded in another app.
const cleaner = createDOMPurify();
const formatting = [
  "p", "br", "strong", "em", "del", "code", "pre", "ul", "ol", "li",
  "blockquote", "a", "h1", "h2", "h3", "h4", "h5", "h6", "hr",
  "b", "i", "u", "s", "sup", "sub", "div", "mark", "small", "q", "dl", "dt", "dd",
  "table", "thead", "tbody", "tr", "th", "td", "span",
];

function allowedUrl(value: string, image: boolean) {
  const url = value.replace(/[\u0000-\u0020\u007f-\u009f]/g, "");
  if (!url || /^[\\/]{2}/.test(url)) return false;
  try {
    const { protocol } = new URL(url, "https://content.invalid/");
    return protocol === "https:" || protocol === "http:" || (!image && protocol === "mailto:");
  } catch {
    return false;
  }
}

cleaner.addHook("uponSanitizeAttribute", (node, attr) => {
  const { attrName: name, attrValue: value } = attr;
  switch (node.nodeName) {
    case "A":
      attr.keepAttr = name === "title" || (name === "href" && allowedUrl(value, false));
      break;
    case "IMG":
      attr.keepAttr = name === "alt" || name === "title" || (name === "src" && allowedUrl(value, true));
      break;
    case "CODE":
      attr.keepAttr = name === "class" && /^language-[\w+-]+$/.test(value);
      break;
    case "SPAN":
      attr.keepAttr = name === "class" && value === "postCitation";
      break;
    default:
      attr.keepAttr = false;
  }
});

cleaner.addHook("afterSanitizeAttributes", node => {
  if (node.nodeName === "A" && node.hasAttribute("href")) {
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noopener noreferrer");
  }
  if (node.nodeName === "IMG") {
    node.setAttribute("loading", "lazy");
    node.setAttribute("referrerpolicy", "no-referrer");
  }
});

interface FormatOptions {
  includeImages?: boolean;
  includeCodeBlockClassNames?: boolean;
}

export function sanitizeContent(source: string, options: FormatOptions = {}): string {
  const attributes = ["href", "title"];
  if (options.includeImages) attributes.push("src", "alt");
  if (options.includeCodeBlockClassNames) attributes.push("class");
  return cleaner.sanitize(source, {
    ALLOWED_TAGS: options.includeImages ? [...formatting, "img"] : formatting,
    ALLOWED_ATTR: attributes,
    ALLOW_ARIA_ATTR: false,
    ALLOW_DATA_ATTR: false,
  });
}

// Keep block and line breaks as word boundaries. Read the inert fragment
// directly so entities are decoded once and markup never reaches the preview.
export function textFromFormattedContent(source: string): string {
  if (!source || !/[<&]/.test(source)) return source || "";
  const fragment = cleaner.sanitize(source, {
    ALLOWED_TAGS: [
      "p", "br", "div", "li", "pre", "blockquote", "hr", "dt", "dd",
      "h1", "h2", "h3", "h4", "h5", "h6", "th", "td",
    ],
    ALLOWED_ATTR: [],
    RETURN_DOM_FRAGMENT: true,
  });
  if (!fragment) return "";
  for (const block of fragment.querySelectorAll("*")) {
    block.before(" ");
    block.after(" ");
  }
  return (fragment.textContent ?? "").replace(/\s+/g, " ").trim();
}
