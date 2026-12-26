import models from "../../models/index.cjs";
import type { User } from "../../models/instances.js";
import type { Done } from "../../models/methods.js";

export async function anonymousSystemUser() {
  const [user] = await models.User.findOrCreate({
    where: {
      email: "system.anonymous.user72@citizens.is",
    },
    defaults: {
      profile_data: { isAnonymousUser: true },
      email: "system.anonymous.user72@citizens.is",
      name: "Anonymous",
      notifications_settings:
        models.AcNotification.anonymousNotificationSettings,
      status: "active",
    },
  });
  return user;
}
export default function getAnonymousUser(done: Done<User>) {
  anonymousSystemUser().then(
    (user) => done(null, user),
    (error) => done(error),
  );
}
