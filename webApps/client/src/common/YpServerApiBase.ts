import { YpCodeBase } from "./YpCodeBaseclass.js";

export class YpServerApiBase extends YpCodeBase {
  protected baseUrlPath = "/api";

  static transformCollectionTypeToApi(type: string): string {
    let transformedApiType;

    switch (type) {
      case "domain":
        transformedApiType = "domains";
        break;
      case "community":
        transformedApiType = "communities";
        break;
      case "group":
        transformedApiType = "groups";
        break;
      case "post":
        transformedApiType = "posts";
        break;
      case "user":
        transformedApiType = "users";
        break;
      default:
        transformedApiType = "";
        console.error(`Cant find collection type transform for ${type}`);
    }

    return transformedApiType;
  }

  protected async fetchWrapper(
    url: string,
    options: RequestInit = {},
    showUserError = true,
    errorId: string | undefined = undefined,
    throwError: boolean = false
  ) {
    if (!options.headers) {
      options.headers = {
        "Content-Type": "application/json",
      };
    }
    // A generic write could contain credentials or have non-repeatable effects.
    // Only the originating editor knows if a draft can be offered for review.
    const isWrite = ["POST", "PATCH", "PUT", "DELETE"].includes(options.method?.toUpperCase() ?? "");
    if (isWrite && !navigator.onLine) {
      if (showUserError) this.showToast(this.t("youAreOfflineCantSend"));
      throw new Error("offline");
    }
    let response: Response;
    try {
      response = await fetch(url, options);
    } catch (error) {
      if (options.signal?.aborted || throwError) throw error;
      this.fireGlobal("yp-network-error", { showUserError, errorId });
      // A caller may treat a resolved write as permission to discard its draft.
      if (isWrite) throw error;
      return null;
    }
    options.signal?.throwIfAborted();
    // Group settings or the remaining allowance can change after preflight.
    if (response.status === 409 && url.startsWith(this.baseUrlPath + "/pending/")) {
      const conflict = await response.clone().json().catch(() => null);
      if (conflict?.code === "GROUP_VOTE_LIMIT" || conflict?.code === "GROUP_POSTS_CLOSED" ||
          conflict?.code === "GROUP_DEBATE_CLOSED" || conflict?.code === "GROUP_VOTING_CLOSED") {
        return { isError: true, code: conflict.code };
      }
    }
    return this.handleResponse(response, showUserError, errorId, throwError);
  }

  accessError() {
    if (!navigator.onLine) {
      this.showToast(this.t("youAreOffline"));
    } else {
      window.appUser.loginFor401(window.appGlobals.retryMethodAfter401Login);
    }
  }

  protected async handleResponse(
    response: Response,
    showUserError: boolean,
    errorId: string | undefined = undefined,
    throwError = false
  ) {
    if (response.status === 401) {
      // The current dialog reports both bad credentials and an existing email
      // during registration. A new login would cancel the deferred action.
      if (errorId === "login") return null;
      this.accessError();
      return;
    }
    if (response.ok) {
      let responseJson = null;
      try {
        responseJson = await response.json();
      } catch (error) {
        if (
          response.status === 200 || response.status === 204 ||
          response.statusText === "OK"
        ) {
          // Do nothing
        } else {
          this.fireGlobal("yp-network-error", {
            response: response,
            jsonError: error,
            showUserError,
            errorId,
          });

          if (throwError) {
            throw error;
          }
        }
      }
      if (responseJson !== null) {
        return responseJson;
      } else {
        return true;
      }
    } else {
      if (response.status == 429 && errorId !== "formError" && !throwError) {
        let responseJson = null;
        try {
          responseJson = await response.json();
        } catch (error) {
          responseJson = null;
        }

        if (responseJson) {
          return responseJson;
        }

        this.fireGlobal("yp-network-error", {
          response: response,
          showUserError,
          errorId,
        });
      } else {
        this.fireGlobal("yp-network-error", {
          response: response,
          showUserError,
          errorId,
        });

        if (throwError) {
          throw response.statusText;
        }
        return null;
      }
    }
  }
}
