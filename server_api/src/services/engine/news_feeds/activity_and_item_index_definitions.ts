export function commonIndexForActivitiesAndNewsFeeds(createdAtField: string) {
  return [
    {
      fields: ["post_id", "user_id", createdAtField, "id"],
      where: {
        status: "active",
        deleted: false,
      },
    },
  ];
}
