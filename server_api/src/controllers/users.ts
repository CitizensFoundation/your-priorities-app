import { Router } from "express";
import passport from "passport";
import auth from "../authorization.cjs";
import { UserSessionsController } from "./users/UserSessionsController.js";
import { UserRegistrationController } from "./users/UserRegistrationController.js";
import { UserModerationController } from "./users/UserModerationController.js";
import { UserProfileController } from "./users/UserProfileController.js";
import { UserAccessController } from "./users/UserAccessController.js";
import { UserRemovalController } from "./users/UserRemovalController.js";
import { UserPasswordsController } from "./users/UserPasswordsController.js";
import { UserActivityController } from "./users/UserActivityController.js";
import { UserInvitationsController } from "./users/UserInvitationsController.js";
import { UserAccountsController } from "./users/UserAccountsController.js";
import { UserKeysController } from "./users/UserKeysController.js";
import { UserFeaturesController } from "./users/UserFeaturesController.js";
import { UserAudkenniController } from "./users/UserAudkenniController.js";
import { UserProvidersController } from "./users/UserProvidersController.js";

const router: Router = Router();

// Login
router.post("/login", UserSessionsController.login);
router.put("/setRegistrationAnswers", UserRegistrationController.answers);
// Register
router.post("/register", UserRegistrationController.register);
// Register anonymous
router.post("/register_anonymously", UserRegistrationController.anonymous);
// Moderation
router.delete(
  "/:userId/:itemId/:itemType/:actionType/process_one_moderation_item",
  auth.can("edit user"),
  UserModerationController.processOne,
);
router.delete(
  "/:userId/:actionType/process_many_moderation_item",
  auth.can("edit user"),
  UserModerationController.processMany,
);
router.get(
  "/:userId/moderate_all_content",
  auth.can("edit user"),
  UserModerationController.all,
);
// Edit User
router.put("/:id", auth.can("edit user"), UserProfileController.update);
router.get("/:id", auth.can("edit user"), UserProfileController.get);
router.get("/loggedInUser/promoterRights", UserAccessController.promoterRights);
router.get("/loggedInUser/adminRights", UserAccessController.adminRights);
router.get(
  "/loggedInUser/adminRightsWithNames",
  UserAccessController.adminRightsWithNames,
);
router.get("/loggedInUser/memberships", UserAccessController.memberships);
router.get(
  "/loggedInUser/membershipsWithNames",
  UserAccessController.membershipsWithNames,
);
router.put("/loggedInUser/setLocale", UserProfileController.setLocale);
router.get("/loggedInUser/isloggedin", UserSessionsController.current);
router.delete("/delete_current_user", UserRemovalController.remove);
router.delete("/anonymize_current_user", UserRemovalController.anonymize);
router.post("/logout", UserSessionsController.logout);
// Reset password
router.post("/forgot_password", UserPasswordsController.forgot);
router.get("/reset/:token", UserPasswordsController.checkReset);
router.post("/createActivityFromApp", UserActivityController.create);
router.post("/reset/:token", UserPasswordsController.reset);
router.get("/get_invite_info/:token", UserInvitationsController.info);
router.post(
  "/accept_invite/:token",
  auth.isLoggedIn,
  UserInvitationsController.accept,
);
router.put(
  "/missingEmail/setEmail",
  auth.isLoggedInNoAnonymousCheck,
  UserAccountsController.setEmail,
);
router.put(
  "/missingEmail/emailConfirmationShown",
  auth.isLoggedIn,
  UserAccountsController.confirmationShown,
);
router.delete(
  "/disconnectFacebookLogin",
  auth.isLoggedIn,
  UserAccountsController.disconnectFacebook,
);
router.delete(
  "/disconnectSamlLogin",
  auth.isLoggedIn,
  UserAccountsController.disconnectSaml,
);
router.post("/createApiKey", auth.isLoggedIn, UserKeysController.create);
router.put(
  "/missingEmail/linkAccounts",
  auth.isLoggedIn,
  UserAccountsController.link,
);
router.get("/available/groups", UserFeaturesController.availableGroups);
router.get("/has/AutoTranslation", UserFeaturesController.hasTranslation);
router.get("/has/PlausibleSiteName", UserFeaturesController.hasPlausible);
router.get("/PlausibleFavIcon/:sourceName", UserFeaturesController.favicon);
router.get(
  "/:id/status_update/:bulkStatusUpdateId",
  UserActivityController.status,
);
// Audkenni REST Authentication
router.post("/auth/audkenni-rest/start", UserAudkenniController.start);
router.post(
  "/auth/audkenni-rest/continue",
  UserAudkenniController.continueLogin,
);
router.get("/auth/audkenni-rest/poll/:id", UserAudkenniController.poll);
// Facebook Authentication
router.get("/auth/facebook", UserProvidersController.facebook);
router.get("/auth/audkenni", UserProvidersController.audkenni);
router.get("/auth/oidc", UserProvidersController.oidc);
// SAML Authentication
router.get("/auth/saml", UserProvidersController.saml);
router.get("/auth/facebook/callback", UserProvidersController.facebookCallback);
router.get("/auth/oidc/callback", UserProvidersController.oidcCallback);
router.get("/auth/audkenni/callback", UserProvidersController.audkenniCallback);
router.get(
  "/auth/twitter/callback",
  passport.authenticate("twitter", { failureRedirect: "/" }),
  UserProvidersController.complete,
);
// Google Authentication
router.get("/auth/google", UserProvidersController.google);
router.get(
  "/auth/google/callback",
  passport.authenticate("google", { failureRedirect: "/" }),
  UserProvidersController.complete,
);
// GitHub Authentication
router.get("/auth/github", UserProvidersController.github);
router.get(
  "/auth/github/callback",
  passport.authenticate("github", { failureRedirect: "/" }),
  UserProvidersController.complete,
);

export default router;
