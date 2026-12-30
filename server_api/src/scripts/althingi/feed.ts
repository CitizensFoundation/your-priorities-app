import { XMLParser, XMLValidator } from "fast-xml-parser";
import { CommandError, argument, positiveInt } from "../command.js";

const categories = [
  "Atvinnuvegir",
  "Erlend samskipti",
  "Hagstjórn",
  "Heilsa og heilbrigði",
  "Lög og réttur",
  "Mennta- og menningarmál",
  "Samfélagsmál",
  "Samgöngumál",
  "Stjórnarskipan og stjórnsýsla",
  "Trúmál og kirkja",
  "Umhverfismál",
];

const origin = "https://www.althingi.is";
function feedUrl(value: string) {
  const url = new URL(value, origin);
  if (
    !["www.althingi.is", "althingi.is"].includes(url.hostname) ||
    !["http:", "https:"].includes(url.protocol) ||
    url.port ||
    url.username ||
    url.password
  )
    throw new CommandError("Invalid Althingi link");
  url.protocol = "https:";
  return url.href;
}

function nodes(value: unknown): unknown[] {
  if (value == null || value === "") return [];
  return Array.isArray(value) ? value : [value];
}
function field(value: unknown, key: string): unknown {
  const item = nodes(value)[0];
  return item && typeof item === "object" ? Reflect.get(item, key) : undefined;
}
function text(value: unknown) {
  const first = nodes(value)[0];
  const raw = typeof first === "string" ? first : field(first, "#text");
  return typeof raw === "string" ? raw.trim() : "";
}
function capitalize(value: string) {
  return value.slice(0, 1).toUpperCase() + value.slice(1).toLowerCase();
}

async function xml(url: string, root: string) {
  const response = await fetch(feedUrl(url), {
    redirect: "error",
    signal: AbortSignal.timeout(30000),
    headers: { "User-Agent": "Your Priorities Althingi importer" },
  });
  if (!response.ok)
    throw new CommandError("Althingi request failed, HTTP " + response.status);
  const body = await response.text();
  if (/<!DOCTYPE/i.test(body) || XMLValidator.validate(body) !== true)
    throw new CommandError("Invalid Althingi XML");
  const parsed: unknown = new XMLParser({
    ignoreAttributes: false,
    parseTagValue: false,
  }).parse(body);
  const result = field(parsed, root);
  if (result === undefined)
    throw new CommandError("Unexpected Althingi document");
  return result;
}

function status(detail: unknown) {
  const explicit = text(field(field(detail, "mál"), "staðamáls"));
  if (explicit) return explicit;
  const sessions = field(detail, "atkvæðagreiðslur");
  if (!nodes(sessions).length) return "Lagt fram";
  let result = "Í ferli";
  for (const vote of nodes(field(sessions, "atkvæðagreiðsla"))) {
    if (text(field(vote, "tegund")) !== "Till.") continue;
    result =
      text(field(field(vote, "samantekt"), "afgreiðsla")) === "samþykkt"
        ? "Samþykkt"
        : "Fellt";
  }
  return result;
}

export interface Issue {
  dataType: "lawIssue";
  sessionId: string;
  issueId: string;
  name: string;
  description: string;
  xmlLink: string;
  externalHtmlLink: string;
  issueType: string;
  topCategory: string;
  topCategoryId: number;
  subCategory: string;
  issueStatus: string;
  groupId: number;
}
export async function* issues(
  sessionId: string,
  groups: Map<number, number>,
): AsyncGenerator<Issue> {
  const list = await xml(
    "/altext/xml/thingmalalisti/?lthing=" + sessionId,
    "málaskrá",
  );
  for (const entry of nodes(field(list, "mál"))) {
    const issueType = text(field(field(entry, "málstegund"), "heiti"));
    if (/Fyrirspurn|Beiðni um skýrslu/i.test(issueType)) continue;
    const issueId = String(
      positiveInt(text(field(entry, "@_málsnúmer")), "issue ID"),
    );
    const name = capitalize(
      argument(text(field(entry, "málsheiti")), "issue title"),
    );
    const xmlLink = feedUrl(
      argument(text(field(entry, "xml")), "issue XML link"),
    );
    const externalHtmlLink = feedUrl(
      argument(text(field(entry, "html")), "issue link"),
    );
    const detail = await xml(xmlLink, "þingmál");
    const headings = nodes(field(field(detail, "efnisflokkar"), "yfirflokkur"));
    const heading = headings[1] ?? headings[0];
    let topCategory = text(field(heading, "heiti"));
    let subCategory = text(field(field(heading, "efnisflokkur"), "heiti"));
    // The source omits category assignments on the two original budget items.
    if (!topCategory && sessionId === "146" && ["1", "2"].includes(issueId)) {
      topCategory = "Hagstjórn";
      subCategory = "Fjárreiður ríkisins";
    }
    const topCategoryId = categories.indexOf(topCategory) + 1;
    const groupId = groups.get(topCategoryId);
    if (!groupId) continue;
    const description = `${capitalize(issueType)}. ${name}. ${topCategory}. ${subCategory}. Málið á Alþingi: ${externalHtmlLink}`;
    yield {
      dataType: "lawIssue",
      sessionId,
      issueId,
      name,
      description,
      xmlLink,
      externalHtmlLink,
      issueType,
      topCategory,
      topCategoryId,
      subCategory,
      issueStatus: status(detail),
      groupId,
    };
  }
}
