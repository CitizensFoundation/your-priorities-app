import type { Request, RequestHandler } from "express";
import type { Community, Group } from "./models/instances.js";
import type { DbId } from "./models/methods.js";
import { collectionRules } from "./authorization/collections.js";
import { contentRules } from "./authorization/content.js";
import {
  communityAccess,
  communityAdmin,
  domainAdmin,
  evaluate,
  groupAccess,
  groupAdminForCreate,
  groupForCreate,
  isAuthenticated,
  isAuthenticatedNoAnonymousCheck,
  loginRequired,
  onLoginList,
  type Decision,
  type Entity,
  type Rule,
} from "./authorization/access.js";

type Role = keyof typeof collectionRules | keyof typeof contentRules;
const roles: Record<Role, Rule> = { ...collectionRules, ...contentRules };
type RoleEntity<R extends string> = R extends `${infer Name}.${string}`
  ? Name
  : never;
type EntityName = RoleEntity<Role>;

const entities = {
  user: {
    patterns: [/users\/(\w+)/],
    message: "Expected url like /users/:userId",
  },
  domain: {
    patterns: [
      /domains\/(\w+)/,
      /videos\/(\w+)/,
      /communities\/(\w+)/,
      /groups\/(\w+)/,
      /images\/(\w+)/,
      /allOurIdeas\/(\w+)/,
      /assistants\/(\w+)/,
    ],
    message: "Expected url like /domains/:domainId",
  },
  organization: {
    patterns: [/organizations\/(\w+)/],
    message: "Expected url like /organizations/:organizationId",
  },
  bulkStatusUpdates: {
    patterns: [/bulk_status_updates\/(\w+)/],
    message: "Expected url like /bulk_status_updates/:communityId",
  },
  community: {
    patterns: [/communities\/(\w+)/, /videos\/(\w+)/, /images\/(\w+)/],
    message: "Expected url like /communities/:communityId",
  },
  group: {
    patterns: [
      /groups\/(\w+)/,
      /videos\/(\w+)/,
      /allOurIdeas\/(\w+)/,
      /agents\/(\w+)/,
      /pdf_processing\/(\w+)/,
      /docx_processing\/(\w+)/,
      /xls_processing\/(\w+)/,
      /ppt_processing\/(\w+)/,
      /feedback\/(\w+)/,
      /assistants\/(\w+)/,
      /ltp\/crt\/(\w+)/,
      /images\/(\w+)/,
    ],
    message: "Expected url like /groups/:groupId",
  },
  post: {
    patterns: [
      /posts\/(\w+)/,
      /images\/(\w+)/,
      /videos\/(\w+)/,
      /ratings\/(\w+)/,
      /agents\/(\w+)/,
      /ltp\/crt\/(\w+)/,
      /audios\/(\w+)/,
    ],
    message: "Expected url like /posts/:postId or /images/:postId",
  },
  point: {
    patterns: [/points\/(\w+)/, /videos\/(\w+)/, /audios\/(\w+)/],
    message: "Expected url like /points/:pointId",
  },
  image: {
    patterns: [/images\/(\w+)/],
    message: "Expected url like /images/:imageId",
  },
  category: {
    patterns: [/categories\/(\w+)/],
    message: "Expected url like /categories/:categoryId",
  },
  createCommunityBulkStatusUpdate: {
    patterns: [/bulk_status_updates\/(\w+)/],
    message: "Expected url like /bulk_status_update/:communityId",
  },
  createGroupCategory: {
    patterns: [/categories\/(\w+)/],
    message: "Expected url like /categories/:groupId",
  },
  createGroupPost: {
    patterns: [
      /posts\/(\w+)/,
      /videos\/(\w+)/,
      /audios\/(\w+)/,
      /agents\/(\w+)/,
      /ltp\/crt\/(\w+)/,
    ],
    message: "Expected url like /posts/:groupId",
  },
  createGroupPoint: {
    patterns: [/points\/(\w+)/],
    message: "Expected url like /points/:groupId",
  },
  createCommunityGroup: {
    patterns: [/groups\/(\w+)/, /allOurIdeas\/(\w+)/],
    message: "Expected url like /groups/:communityId",
  },
  createDomainCommunity: {
    patterns: [/communities\/(\w+)/, /groups\/(\w+)/, /allOurIdeas\/(\w+)/],
    message: "Expected url like /communities/:communityId",
  },
  createDomainOrganization: {
    patterns: [/organizations\/(\w+)/],
    message: "Expected url like /organizations/:domainId",
  },
  createCommunityOrganization: {
    patterns: [/organizations\/(\w+)/],
    message: "Expected url like /organizations/:communityId",
  },
} satisfies Record<EntityName, { patterns: RegExp[]; message: string }>;

const actions = {
  "edit domain": "domain.admin",
  "edit organization": "organization.admin",
  "edit community": "community.admin",
  "edit group": "group.admin",
  "edit post": "post.admin",
  "send status change": "post.statusChange",
  "edit user": "user.admin",
  "edit category": "category.admin",
  "edit point": "point.admin",
  "delete point": "point.admin",
  "edit bulkStatusUpdate": "bulkStatusUpdates.admin",
  "edit community marketing": "community.marketing",
  "edit group marketing": "group.marketing",
  "view organization": "organization.viewUser",
  "view domain": "domain.viewUser",
  "view community": "community.viewUser",
  "view group": "group.viewUser",
  "add to group": "group.addTo",
  "view post": "post.viewUser",
  "view category": "category.viewUser",
  "view point": "point.viewUser",
  "add to point": "point.addTo",
  "view image": "image.viewUser",
  "vote on post": "post.vote",
  "vote on point": "point.vote",
  "rate post": "post.vote",
  "add post user images": "post.vote",
  "create domainOrganization":
    "createDomainOrganization.createDomainOrganization",
  "create communityOrganization":
    "createCommunityOrganization.createCommunityOrganization",
  "create community": "createDomainCommunity.createCommunity",
  "create group": "createCommunityGroup.createGroup",
  "create post": "createGroupPost.createPost",
  "create media": "createGroupPost.createPost",
  "create category": "createGroupCategory.createCategory",
  "create point": "createGroupPoint.createPoint",
  "create bulkStatusUpdate":
    "createCommunityBulkStatusUpdate.createBulkStatusUpdate",
} satisfies Record<string, Role>;

// authorized 1.x exposes a singleton with callback-based entity and role getters.
interface Manager {
  can(...actions: string[]): RequestHandler;
  UnauthorizedError: new (message: string) => Error;
  entity(
    name: string,
    callback: (
      req: Request,
      done: (error: Error | null, value?: Entity) => void,
    ) => void,
  ): void;
  role(
    name: string,
    callback: (entity: Entity, req: Request, done: Decision) => void,
  ): void;
  action(name: string, roles: Role[]): void;
}
const manager: Manager = require("authorized");

for (const [name, { patterns, message }] of Object.entries(entities)) {
  manager.entity(name, (req, done) => {
    for (const pattern of patterns) {
      const match = req.originalUrl.match(pattern);
      if (match) return done(null, { id: match[1] });
    }
    done(new Error(message));
  });
}
for (const [name, rule] of Object.entries(roles)) {
  manager.role(name, (entity, req, done) => evaluate(rule(entity, req), done));
}
for (const [action, role] of Object.entries(actions))
  manager.action(action, [role]);

function callbackRule(rule: Rule) {
  return (entity: Entity, req: Request, done: Decision) =>
    evaluate(rule(entity, req), done);
}
type Check<T> = (target: T, req: Request, done: Decision) => void;
interface Authorization extends Manager {
  isAuthenticated: typeof isAuthenticated;
  isAuthenticatedNoAnonymousCheck: typeof isAuthenticatedNoAnonymousCheck;
  isLoggedIn: RequestHandler;
  isLoggedInNoAnonymousCheck: RequestHandler;
  authNeedsGroupForCreate: Check<Entity>;
  authNeedsGroupAdminForCreate: Check<Entity>;
  authNeedsCommunityAdminForCreate: Check<Entity>;
  hasDomainAdmin: Check<DbId>;
  hasCommunitySsnLoginListAccess: Check<Community>;
  hasCommunityAccess: Check<Community>;
  isGroupMemberOrOpenToCommunityMember: Check<Group>;
}
const auth: Authorization = Object.assign(manager, {
  isAuthenticated,
  isAuthenticatedNoAnonymousCheck,
  isLoggedIn: loginRequired(isAuthenticated),
  isLoggedInNoAnonymousCheck: loginRequired(isAuthenticatedNoAnonymousCheck),
  authNeedsGroupForCreate: callbackRule(groupForCreate),
  authNeedsGroupAdminForCreate: callbackRule(groupAdminForCreate),
  authNeedsCommunityAdminForCreate: callbackRule(communityAdmin),
  hasDomainAdmin: (id: DbId, req: Request, done: Decision) =>
    evaluate(domainAdmin({ id }, req), done),
  hasCommunitySsnLoginListAccess: (
    community: Community,
    req: Request,
    done: Decision,
  ) => evaluate(onLoginList(community, req), done),
  hasCommunityAccess: (community: Community, req: Request, done: Decision) =>
    evaluate(communityAccess(community, req), done),
  isGroupMemberOrOpenToCommunityMember: (
    group: Group,
    req: Request,
    done: Decision,
  ) => evaluate(groupAccess(group, req), done),
});

export = auth;
