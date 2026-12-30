import type { ScopeName } from "../../models/scopes.js";
import type { Group } from "../../models/instances.js";
export const allowedPostNavigationFilters = [
  "oldest",
  "newest",
  "top",
  "most_debated",
  "random",
  "alphabetical",
];

const allowedPostNavigationStatuses = [
  "open",
  "failed",
  "successful",
  "in_progress",
] as const satisfies readonly ScopeName<"Post">[];
export type NavigationStatus = (typeof allowedPostNavigationStatuses)[number];
export function isNavigationStatus(
  status: unknown,
): status is NavigationStatus {
  return allowedPostNavigationStatuses.some((value) => value === status);
}

export const postNavigationPageSize = 20;

export const officialStatusToPostNavigationStatus = (
  officialStatus: number | null,
): NavigationStatus | undefined => {
  const status = Number.parseInt(String(officialStatus));

  if (status === 0) {
    return "open";
  } else if (status === 2) {
    return "successful";
  } else if (status === -2) {
    return "failed";
  } else if (status === -1 || status === 1) {
    return "in_progress";
  } else {
    return undefined;
  }
};

export const defaultPostNavigationFilterForGroup = (
  group: Pick<Group, "configuration">,
) => {
  if (
    group.configuration &&
    group.configuration.forcePostSortMethodAs &&
    allowedPostNavigationFilters.indexOf(
      group.configuration.forcePostSortMethodAs,
    ) > -1
  ) {
    return group.configuration.forcePostSortMethodAs;
  } else if (
    group.configuration &&
    group.configuration.canAddNewPosts != undefined
  ) {
    if (group.configuration.canAddNewPosts === true) {
      return "newest";
    } else if (
      group.configuration.canAddNewPosts === false &&
      group.configuration.canVote === false
    ) {
      return "top";
    } else {
      return "random";
    }
  } else {
    return "newest";
  }
};

export const getPostNavigationStatusSql = (statusFilter: NavigationStatus) => {
  if (statusFilter === "open") {
    return "p.official_status = 0";
  } else if (statusFilter === "successful") {
    return "p.official_status = 2";
  } else if (statusFilter === "failed") {
    return "p.official_status = -2";
  } else {
    return "p.official_status IN (-1, 1)";
  }
};

export const getPostNavigationCategoryId = (categoryId: unknown) => {
  if (typeof categoryId !== "string" || !categoryId || categoryId === "null") {
    return undefined;
  }

  const parsedCategoryId = parseInt(categoryId);
  return isNaN(parsedCategoryId) ? undefined : parsedCategoryId;
};
