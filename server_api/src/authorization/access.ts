import { Op, type Transaction } from "sequelize";
import type { Request, RequestHandler } from "express";
import models from "../models/index.cjs";
import type { Community, Group } from "../models/instances.js";
import { communityGroupAccess } from "./subscribers.js";
import type { ContributionGroup, DbId } from "../models/methods.js";
import log from "../utils/loggerTs.js";

export interface Entity {
  id: DbId;
}
export type Decision = (error: unknown, allowed: boolean) => void;
export type Rule = (entity: Entity, req: Request) => Promise<boolean>;

export function defineRules<K extends string>(
  rules: Record<K, Rule>,
): Record<K, Rule> {
  return rules;
}

export function evaluate(promise: Promise<boolean>, done: Decision) {
  promise.then(
    (result) => done(null, result),
    (error) => {
      log.error("Authorization lookup failed", { error });
      done(null, false);
    },
  );
}
// Domain and Category have no user_id column. Older callers can still
// supply a hydrated object with an owner, so only use an explicit id.
export function ownerId(record: object) {
  return "user_id" in record && typeof record.user_id === "number"
    ? record.user_id
    : null;
}

export function isAuthenticated(
  req: Request,
  group?: Pick<Group, "configuration"> | null,
) {
  if (req.user?.profile_data?.isAnonymousUser === true) {
    return !!(
      group?.configuration?.allowAnonymousUsers ||
      group?.configuration?.allowOneTimeLoginWithName
    );
  }
  return req.isAuthenticated();
}

export function isAuthenticatedNoAnonymousCheck(req: Request): boolean {
  return req.isAuthenticated();
}

export function loginRequired(
  check: (req: Request) => boolean,
): RequestHandler {
  return (req, _res, next) => {
    if (check(req)) return next();
    next({ status: 401, error: "Not authorized" });
  };
}

export function hasAgentKey(req: Request) {
  const key = process.env.PS_TEMP_AGENTS_FABRIC_GROUP_API_KEY;
  return !!key && req.headers["x-api-key"] === key;
}

type AccessCommunity = Pick<
  Community,
  "access" | "configuration" | "hasCommunityAdmins" | "hasCommunityUsers"
>;
export type AccessGroup = Pick<
  Group,
  "access" | "configuration" | "hasGroupAdmins" | "hasGroupUsers"
> & { Community?: AccessCommunity | null };

// Hold the grant used to authorize a write until the write commits. Route
// checks outside a transaction still use ordinary reads.
function grantOptions(transaction?: Transaction) {
  return transaction
    ? { transaction, lock: transaction.LOCK.KEY_SHARE }
    : undefined;
}

export async function onLoginList(
  community: Pick<Community, "configuration">,
  req: Request,
  transaction?: Transaction,
) {
  const id = community.configuration?.ssnLoginListDataId;
  if (!id || !req.user?.ssn) return false;
  const where = {
    id,
    "data.ssns::jsonb": { [Op.contains]: JSON.stringify([req.user.ssn]) },
  };
  return !!(await models.GeneralDataStore.findOne({
    where,
    attributes: ["id"],
    transaction,
    lock: transaction?.LOCK.SHARE,
  }));
}

export async function correctProvider(
  req: Request,
  group?: AccessGroup | null,
  transaction?: Transaction,
) {
  if (!group || !isAuthenticated(req, group) || !req.user) return false;
  const community = group.Community;
  if (
    !group.configuration?.forceSecureSamlLogin &&
    !community?.configuration?.forceSecureSamlLogin
  )
    return true;
  if (await group.hasGroupAdmins([req.user.id], grantOptions(transaction)))
    return true;
  // In a community with a configured login list, membership determines access.
  if (community?.configuration?.ssnLoginListDataId && req.user.ssn)
    return onLoginList(community, req, transaction);
  if (req.user.loginProvider !== "saml") return false;
  return (
    !group.configuration?.forceSecureSamlEmployeeLogin ||
    !!req.user.private_profile_data?.saml_agency
  );
}

export async function communityAccess(
  community: AccessCommunity,
  req: Request,
  transaction?: Transaction,
) {
  if (!req.user) return false;
  const options = grantOptions(transaction);
  return (
    (await community.hasCommunityUsers([req.user.id], options)) ||
    (await community.hasCommunityAdmins([req.user.id], options)) ||
    onLoginList(community, req, transaction)
  );
}

export async function groupAccess(
  group: AccessGroup,
  req: Request,
  transaction?: Transaction,
) {
  const community = group.Community;
  const open = group.access === models.Group.ACCESS_OPEN_TO_COMMUNITY;
  if (open && community?.access === models.Community.ACCESS_PUBLIC) return true;
  if (!isAuthenticated(req)) return hasAgentKey(req);
  if (!req.user) return false;
  const options = grantOptions(transaction);
  if (await group.hasGroupUsers([req.user.id], options)) return true;
  if (community && communityGroupAccess(models).includes(group.access)) {
    return (
      community.access === models.Community.ACCESS_PUBLIC ||
      communityAccess(community, req, transaction)
    );
  }
  return group.hasGroupAdmins([req.user.id], options);
}

export const accessColumns = [
  "id",
  "access",
  "user_id",
  "configuration",
] as const;
export const communityInclude = (required = true) => ({
  model: models.Community,
  required,
  attributes: accessColumns,
});

// Creation permits the group owner. Voting permits the post's author.
// In either case use the owner of the row just read under the lock.
export async function canContribute(
  req: Request,
  group: AccessGroup,
  owner: number | null,
  transaction?: Transaction,
) {
  if (hasAgentKey(req)) return true;
  if (!(await correctProvider(req, group, transaction))) return false;
  return (
    group.access === models.Group.ACCESS_PUBLIC ||
    owner === req.user?.id ||
    groupAccess(group, req, transaction)
  );
}

export type Contribution =
  | { type: "create" }
  | { type: "reviewedPoint" | "vote"; author: number | null };

// The caller already holds the group lock. Look up the current parent in
// a separate statement so a concurrent transfer cannot leave a stale join.
export async function authorizedContributionCommunity(
  req: Request,
  group: ContributionGroup,
  transaction: Transaction,
  action: Contribution,
) {
  const Community = await group.getCommunity({
    attributes: [...accessColumns, "domain_id"],
    transaction,
    lock:
      action.type === "vote"
        ? transaction.LOCK.SHARE
        : transaction.LOCK.NO_KEY_UPDATE,
  });
  if (!Community) return null;
  // A reviewed point requires both permission to create in the group
  // and visibility of the original post.
  let owner = group.user_id;
  if (action.type === "vote") owner = action.author;
  if (action.type === "reviewedPoint" && action.author !== owner) owner = null;
  const allowed = await canContribute(
    req,
    Object.assign(group, { Community }),
    owner,
    transaction,
  );
  return allowed ? Community : null;
}

export const groupForCreate: Rule = async ({ id }, req) => {
  if (hasAgentKey(req)) return true;
  const group = await models.Group.findOne({
    where: { id },
    attributes: accessColumns,
    include: [communityInclude()],
  });
  return !!group && canContribute(req, group, group.user_id);
};

export function administersGroup(
  group: Pick<Group, "user_id" | "hasGroupAdmins">,
  userId: number,
  transaction?: Transaction,
) {
  if (group.user_id === userId) return true;
  // The group lock protects its owner. Keep a separate admin grant
  // from being revoked during a transactional move.
  return group.hasGroupAdmins([userId], {
    transaction,
    lock: transaction?.LOCK.KEY_SHARE,
  });
}

export const groupAdminForCreate: Rule = async ({ id }, req) => {
  const group = await models.Group.findOne({
    where: { id },
    attributes: accessColumns,
    include: [communityInclude()],
  });
  if (!group || !isAuthenticated(req, group) || !req.user) return false;
  if (await administersGroup(group, req.user.id)) return true;
  return (
    !!group.Community &&
    group.access === models.Group.ACCESS_OPEN_TO_COMMUNITY &&
    group.Community.hasCommunityAdmins([req.user.id])
  );
};
export const communityAdmin: Rule = async ({ id }, req) => {
  if (!isAuthenticated(req) || !req.user) return false;
  const community = await models.Community.findOne({
    where: { id },
    attributes: accessColumns,
  });
  return (
    !!community &&
    (community.user_id === req.user.id ||
      community.hasCommunityAdmins([req.user.id]))
  );
};
export const domainAdmin: Rule = async ({ id }, req) => {
  if (!isAuthenticated(req) || !req.user) return false;
  const domain = await models.Domain.findOne({
    where: { id },
    attributes: ["id", "access"],
  });
  return (
    !!domain &&
    (ownerId(domain) === req.user.id || domain.hasDomainAdmins([req.user.id]))
  );
};
