import { isDeepStrictEqual } from "node:util";
import path from "node:path";
import Backend from "i18next-fs-backend";
import i18n from "../../../utils/i18n.js";
import { runCommand } from "../../../../scripts/command.js";
import { collections, methodsFor } from "./FraudRequestValidation.js";
import { scanGroups } from "./scoring.js";
import type { Collection } from "./types.js";

async function eligibleCommunities() {
  const { default: models } = await import("../../../../models/index.cjs");
  return models.Community.findAll({
    where: { "configuration.enableFraudDetection": true },
    attributes: ["id", "name", "data", "hostname"],
    include: [
      { model: models.Domain, attributes: ["id", "name", "domain_name"] },
      {
        model: models.User,
        as: "CommunityAdmins",
        attributes: ["id", "email", "name"],
        through: { attributes: [] },
      },
    ],
  });
}

type Community = Awaited<ReturnType<typeof eligibleCommunities>>[number];

interface Count {
  collectionType: string;
  count: number;
}
function communityLink(community: Community) {
  const domain = community.Domain?.domain_name;
  if (!domain) return "";
  const hosts = new Map([
    ["parliament.scot", "engage"],
    ["multicitychallenge.org", process.env.US_CLUSTER != null ? "ideas" : "yp"],
    ["engage-southampton.ac.uk", "scca-online"],
    ["mycitychallenge.org", "ideas"],
    ["engagebritain.org", "socialcare"],
    ["boliden.com", "sidtjarn"],
  ]);
  const host = hosts.get(domain) ?? community.hostname;
  return `https://${host ? host + "." : ""}${domain}/community/${community.id}`;
}

async function countFor(communityId: number, collectionType: Collection) {
  const { fraudRows, ratingDimensions } = await import("./rows.js");
  const rows = await fraudRows(collectionType, communityId);
  const dimensions =
    collectionType === "ratings" ? await ratingDimensions(rows) : undefined;
  const ids = new Set<number>();
  for (const selectedMethod of methodsFor(collectionType)) {
    for (const group of scanGroups(
      rows,
      { collectionType, selectedMethod },
      dimensions,
    )) {
      for (const item of group.items)
        if (parseInt(item.confidenceScore ?? "0", 10) > 75) ids.add(item.id);
    }
  }
  return ids.size;
}

export class FraudScannerNotifier {
  async scan(communityId: number) {
    const results: Count[] = [];
    for (const collection of collections) {
      const count = await countFor(communityId, collection);
      if (count)
        results.push({
          collectionType: collection[0].toUpperCase() + collection.slice(1),
          count,
        });
    }
    return results;
  }

  async notify(community: Community, results: Count[]) {
    const old = community.data?.lastFraudScanResults ?? [];
    const admins = community.CommunityAdmins ?? [];
    if (!admins.length || !results.length || isDeepStrictEqual(old, results))
      return;
    const { default: queue } = await import("../../../workers/queue.cjs");
    const { default: models } = await import("../../../../models/index.cjs");
    const changes = results.map((result) => {
      const previous = old.find(
        (row) => row.collectionType === result.collectionType,
      );
      return {
        ...result,
        changeFromLastCount: previous
          ? result.count - previous.count
          : undefined,
      };
    });
    const lines = changes
      .map(
        ({ collectionType, count, changeFromLastCount: delta }) =>
          `${collectionType}: ${count.toLocaleString("en")} items` +
          (delta
            ? ` (${delta > 0 ? "+" : ""}${delta.toLocaleString("en")})`
            : ""),
      )
      .join("<br>");
    const token = "notification.email.possibleFraud";
    const content = `<div><h1>${i18n.t(token + "Header")}</h1>
      <p>${i18n.t(token + "Information")}</p><h2>${i18n.t(token + "SubHeader")}</h2>
      <p>${lines}</p><p>${i18n.t(token + "Footer")}</p></div>`;
    const { id, name, hostname } = community;
    for (const admin of admins.slice(0, 5)) {
      await queue.enqueue(
        "send-one-email",
        {
          subject: { translateToken: token + "Header", contentName: name },
          template: "general_user_notification",
          user: { id: admin.id, email: admin.email, name: admin.name },
          domain: community.Domain,
          community: { id, name, hostname },
          object: changes,
          header: "",
          content,
          link: communityLink(community),
        },
        "high",
      );
    }
    await models.sequelize.transaction(async (transaction) => {
      const current = await models.Community.findByPk(id, {
        attributes: ["id", "data"],
        transaction,
        lock: true,
        rejectOnEmpty: true,
      });
      await current.update(
        { data: { ...current.data, lastFraudScanResults: results } },
        { transaction },
      );
    });
  }

  async scanAndNotify() {
    const communities = await eligibleCommunities();
    for (const community of communities)
      await this.notify(community, await this.scan(community.id));
  }
}

export async function runFraudScannerNotifier() {
  await i18n.use(Backend).init({
    lng: "en",
    fallbackLng: "en",
    backend: {
      loadPath: path.resolve(
        import.meta.dirname,
        "../../../locales/{{lng}}/translation.json",
      ),
    },
  });
  await new FraudScannerNotifier().scanAndNotify();
}

if (import.meta.main) await runCommand(runFraudScannerNotifier);
