import { YpAccessHelpers } from "../common/YpAccessHelpers.js";
import { YpMediaHelpers } from "../common/YpMediaHelpers.js";

import { YpCollection, CollectionTabTypes } from "./yp-collection.js";
import { YpCollectionItemsList } from "./yp-collection-items-list.js";
import { customElement, property } from "lit/decorators.js";
import { AcActivities } from "../ac-activities/ac-activities.js";
import { YpNavHelpers } from "../common/YpNavHelpers.js";

@customElement("yp-community")
export class YpCommunity extends YpCollection {
  @property({ type: Boolean }) folder = false;

  protected override fetchCollection(type: string, id: number) {
    return this.folder ? window.serverApi.getCommunityFolder(id) : super.fetchCollection(type, id);
  }

  constructor() {
    super("community", "group", "edit", "group.new");
  }

  override setupTheme() {
    const community = this.collection as YpCommunityData;
    try {
      if (community.configuration && community.configuration.theme) {
        window.appGlobals.theme.setTheme(undefined, community.configuration);
      } else if (community.configuration && community.configuration.themeOverrideColorPrimary) {
        window.appGlobals.theme.setTheme(community.theme_id, community.configuration);
      } else if (community.configuration && community.theme_id) {
        window.appGlobals.theme.setTheme(community.theme_id, community.configuration);
      } else if (community.Domain && community.Domain.configuration.theme) {
        window.appGlobals.theme.setTheme(undefined, community.Domain.configuration);
      } else if (community.Domain && community.Domain.configuration.themeOverrideColorPrimary) {
        window.appGlobals.theme.setTheme(community.Domain.theme_id, community.Domain.configuration);
      } else {
        window.appGlobals.theme.setTheme(community.theme_id || community.Domain?.theme_id || 1);
      }
    } catch (error) {
      console.error("Error setting community theme", error);
    }
  }

  override refresh() {
    if (!this.collection) return;

    const community = this.collection as YpCommunityData;
    if (community.is_community_folder && !this.folder && location.pathname.startsWith("/community/")) {
      // Old shared links use the regular community path even for folders.
      history.replaceState(history.state, "", location.href.replace("/community/", "/community_folder/"));
      window.dispatchEvent(new CustomEvent("location-changed"));
      return;
    }
    super.refresh();
    const isAdmin = YpAccessHelpers.checkCommunityAccess(community);
    const redirect = community.configuration?.redirectToGroupId;
    if (!this.folder && redirect && !isAdmin) {
      YpNavHelpers.redirectTo("/group/" + redirect);
    } else {
      this.collectionItemType = this.folder ? "community" : "group";
      if (this.folder) {
        // Member-only children can omit the parent domain in this response.
        this.collectionItems = community.Communities?.map(child =>
          child.Domain ? child : { ...child, Domain: community.Domain }
        ) ?? [];
        this.createFabIcon = undefined;
        this.createFabLabel = undefined;
      } else {
        this.collectionItems = community.Groups;
        this.setFabIconIfAccess(community.only_admins_can_create_groups, isAdmin);
      }
      if (
        community.CommunityHeaderImages &&
        community.CommunityHeaderImages.length > 0
      ) {
        this.headerImageUrl = YpMediaHelpers.getImageFormatUrl(
          community.CommunityHeaderImages as Array<YpImageData>,
          0);
      }

      this.setupTheme();

      window.appGlobals.analytics.setCommunityAnalyticsTracker(
        community.google_analytics_code
      );
      window.appGlobals.analytics.setCommunityPixelTracker(
        community.configuration.facebookPixelId
      );

      const firstGroup = this.folder ? undefined : community.Groups?.[0];
      window.appGlobals.setAnonymousGroupStatus(firstGroup);
      window.appGlobals.setRegistrationQuestionGroup(firstGroup);
      if (this.folder) this.locationHidden = true;
      else this._hideMapIfNotUsedByGroups();
      this._openHelpPageIfNeededOnce();

      this._setupCommunityBackPath(community);
      this._setupCommunitySaml(community);

      if (
        community.configuration.signupTermsPageId &&
        community.configuration.signupTermsPageId != -1
      ) {
        window.appGlobals.signupTermsPageId =
          community.configuration.signupTermsPageId;
      } else {
        window.appGlobals.signupTermsPageId = undefined;
      }

      if (
        community.configuration &&
        community.configuration.highlightedLanguages
      ) {
        window.appGlobals.setHighlightedLanguages(
          community.configuration.highlightedLanguages
        );
      } else {
        window.appGlobals.setHighlightedLanguages(undefined);
      }
    }

    window.appGlobals.disableFacebookLoginForGroup = false;
    window.appGlobals.externalGoalTriggerGroupId = undefined;
    window.appGlobals.currentGroup = undefined;

    this.requestUpdate();
  }

  _setupCommunitySaml(community: YpCommunityData) {
    if (
      community.configuration &&
      community.configuration.forceSecureSamlLogin &&
      !YpAccessHelpers.checkCommunityAccess(community)
    ) {
      window.appGlobals.currentForceSaml = true;
    } else {
      window.appGlobals.currentForceSaml = false;
    }

    if (
      community.configuration &&
      community.configuration.customSamlDeniedMessage
    ) {
      window.appGlobals.currentSamlDeniedMessage =
        community.configuration.customSamlDeniedMessage;
    } else {
      window.appGlobals.currentSamlDeniedMessage = undefined;
    }

    if (
      community.configuration &&
      community.configuration.customSamlLoginMessage
    ) {
      window.appGlobals.currentSamlLoginMessage =
        community.configuration.customSamlLoginMessage;
    } else {
      window.appGlobals.currentSamlLoginMessage = undefined;
    }
  }

  scrollToGroupItem() {
    if (
      this.selectedTab === CollectionTabTypes.Newsfeed &&
      window.appGlobals.cache.cachedActivityItem
    ) {
      const list = this.$$("#collectionActivities") as AcActivities;
      if (list) {
        list.scrollToItem(window.appGlobals.cache.cachedActivityItem);
        window.appGlobals.cache.cachedActivityItem = undefined;
      } else {
        console.warn("No community activities for scroll to item");
      }
    } else if (this.selectedTab === CollectionTabTypes.Collection) {
      this.scrollToCollectionItemSubClass();
    }
  }

  _setupCommunityBackPath(community: YpCommunityData) {
    if (community && window.location.href.indexOf("/community") > -1) {
      let backPath, headerTitle, headerDescription;
      if (community.CommunityFolder) {
        backPath = "/community_folder/" + community.CommunityFolder.id;
        headerTitle = community.CommunityFolder.name;
        headerDescription = community.CommunityFolder.description;
      } else {
        backPath = "/domain/" + community.domain_id;
        if (community.Domain) {
          headerTitle = community.Domain.name;
          headerDescription = community.Domain.description;
        }
      }
      this.fire("yp-change-header", {
        headerTitle:
          community.configuration && community.configuration.customBackName
            ? community.configuration.customBackName
            : headerTitle,
        headerDescription: headerDescription,
        headerIcon: "group-work",
        useHardBack: this._useHardBack(community.configuration),
        disableCollectionUpLink:
          community.configuration &&
          community.configuration.disableCollectionUpLink === true,
        useInfoIconInsteadOfHelpIcon:
          community.configuration?.useInfoIconInsteadOfHelpIcon ? true : null,
        documentTitle: community.name,
        backPath:
          community.configuration && community.configuration.customBackURL
            ? community.configuration.customBackURL
            : backPath,
      });
    }
  }

  scrollToCollectionItemSubClass() {
    if (!this.collection) return;
    const cache = window.appGlobals.cache;
    const back = this.folder ? cache.backToFolderCommunityItems : cache.backToCommunityGroupItems;
    const item = back?.[this.collection.id];
    const list = this.$$("#collectionItems") as YpCollectionItemsList | null;
    if (item && list) {
      list.scrollToItem(item);
      delete back[this.collection.id];
    }
  }

  override async getCollection() {
    await super.getCollection();
    if (this.collection && this._isCurrentCollection(this.collection.id) &&
      (this.collection as YpCommunityData).Domain) {
      window.appGlobals.setCurrentDomain(
        (this.collection as YpCommunityData).Domain!
      );
    }
  }

  _openHelpPageIfNeededOnce() {
    if (
      this.collection &&
      !sessionStorage.getItem("yp-welcome-for-community-" + this.collection.id)
    ) {
      setTimeout(() => {
        if (
          this.collection &&
          this.collection.configuration &&
          this.collection.configuration.welcomePageId
        ) {
          this.fire("yp-open-page", {
            pageId: this.collection.configuration.welcomePageId,
          });
          sessionStorage.setItem(
            "yp-welcome-for-community-" + this.collection.id,
            "true"
          );
        }
      }, 1200);
    }
  }

  _hideMapIfNotUsedByGroups() {
    let locationHidden = true;
    this.collectionItems?.forEach((group) => {
      if (group.configuration && group.configuration.locationHidden) {
        if (group.configuration.locationHidden != true) {
          locationHidden = false;
        }
      } else {
        locationHidden = false;
      }
    });
    this.locationHidden = locationHidden;
  }
}
