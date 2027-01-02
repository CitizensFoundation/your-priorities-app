import { YpServerApiBase } from './YpServerApiBase.js';

// Both live and reviewed writes use the guarded endpoint. The expected
// account comes from the initiating action, never a later cookie or login.
export function submissionHeaders(ownerId: number | "anonymous", groupId?: number) {
  return {
    "X-YP-Pending-Owner": String(ownerId),
    ...(groupId != null && { "X-YP-Pending-Group": String(groupId) }),
  };
}

export class YpServerApi extends YpServerApiBase {

  public boot() {
    return this.fetchWrapper(this.baseUrlPath + '/domains');
  }

  public isloggedin() {
    return this.fetchWrapper(
      this.baseUrlPath + '/users/loggedInUser/isloggedin', { cache: 'no-store' }
    );
  }

  public getAdminRights() {
    return this.fetchWrapper(
      this.baseUrlPath + '/users/loggedInUser/adminRights', { cache: 'no-store' }
    );
  }

  public getMemberships() {
    return this.fetchWrapper(
      this.baseUrlPath + '/users/loggedInUser/memberships'
    );
  }

  public getAdminRightsWithNames() {
    return this.fetchWrapper(
      this.baseUrlPath + '/users/loggedInUser/adminRightsWithNames'
    );
  }

  public getMembershipsWithNames() {
    return this.fetchWrapper(
      this.baseUrlPath + '/users/loggedInUser/membershipsWithNames'
    );
  }

  public logout() {
    return this.fetchWrapper(this.baseUrlPath + '/users/logout', {
      method: 'POST', cache: 'no-store',
    }, false);
  }

  public setLocale(body: Record<string, unknown>) {
    return this.fetchWrapper(
      this.baseUrlPath + '/users/loggedInUser/setLocale',
      {
        method: 'PUT',
        body: JSON.stringify(body),
      },
      false
    );
  }

  public getRecommendationsForGroup(groupId: number) {
    return this.fetchWrapper(
      this.baseUrlPath +
      `/recommendations/groups/${groupId}/getPostRecommendations`,
      {
        method: 'PUT',
        body: JSON.stringify({}),
      }
    );
  }

  public hasVideoUploadSupport() {
    return this.fetchWrapper(
      this.baseUrlPath + '/videos/hasVideoUploadSupport'
    );
  }

  public hasAudioUploadSupport() {
    return this.fetchWrapper(
      this.baseUrlPath + '/audios/hasAudioUploadSupport'
    );
  }

  public sendVideoView(body: Record<string, unknown>) {
    return this.fetchWrapper(
      this.baseUrlPath + '/videos/videoView',
      {
        method: 'PUT',
        body: JSON.stringify(body),
      },
      false
    );
  }

  public sendAudioView(body: Record<string, unknown>) {
    return this.fetchWrapper(
      this.baseUrlPath + '/audios/audioListen',
      {
        method: 'PUT',
        body: JSON.stringify(body),
      },
      false
    );
  }

  public createActivityFromApp(body: Record<string, unknown>) {
    return this.fetchWrapper(
      this.baseUrlPath + '/users/createActivityFromApp',
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      false
    );
  }

  public marketingTrackingOpen(groupId: number, body: Record<string, unknown>) {
    return this.fetchWrapper(
      this.baseUrlPath + `/groups/${groupId}/marketingTrackingOpen`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      false
    );
  }

  public createApiKey() {
    return this.fetchWrapper(
      this.baseUrlPath + `/users/createApiKey`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      },
      false
    );
  }

  public triggerTrackingGoal(groupId: number, body: Record<string, unknown>) {
    return this.fetchWrapper(
      this.baseUrlPath + `/groups/${groupId}/triggerTrackingGoal`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      false
    );
  }

  public startGeneratingAiImage(
    collectionType: string,
    collectionId: number,
    imageType: string,
    prompt: string,
    generationContext: YpAiImageGenerationContext,
    imageGenerationProfile: YpAiImageGenerationProfile
  ) {
    return this.fetchWrapper(
      this.baseUrlPath +
      `/${YpServerApi.transformCollectionTypeToApi(
        collectionType
      )}/${collectionId}/start_generating/ai_image`, {
      method: 'POST',
      body: JSON.stringify({
        prompt,
        imageType,
        generationContext,
        imageGenerationProfile,
      }),
    }
    );
  }

  public getPromoterRights() {
    return this.fetchWrapper(
      this.baseUrlPath + '/users/loggedInUser/promoterRights'
    );
  }

  public pollForGeneratingAiImage(collectionType: string, collectionId: number, jobId: number) {
    return this.fetchWrapper(
      this.baseUrlPath +
      `/${YpServerApi.transformCollectionTypeToApi(
        collectionType
      )}/${collectionId}/${jobId}/poll_for_generating_ai_image`
    );
  }

  public getCollection(collectionType: string, collectionId: number) {
    return this.fetchWrapper(
      this.baseUrlPath +
      `/${YpServerApi.transformCollectionTypeToApi(
        collectionType
      )}/${collectionId}`
    );
  }

  public getMyDomains(): Promise<Array<YpShortDomainList>> {
    return this.fetchWrapper(this.baseUrlPath + `/domains/${window.appGlobals.domain?.id}/my_domains`) as any;
  }

  public getCommunityFolder(id: number) {
    return this.fetchWrapper(this.baseUrlPath + `/communities/${id}/communityFolders`);
  }

  public getGroupFolder(groupId: number) {
    return this.fetchWrapper(
      this.baseUrlPath +
      `/groups/${groupId}/groupFolder`
    );
  }

  public getCategoriesCount(id: number, tabName: string | undefined, signal?: AbortSignal) {
    return this.fetchWrapper(
      this.baseUrlPath + `/groups/${id}/categories_count/${tabName}`,
      { signal },
      !signal
    );
  }

  public getGroupPosts(searchUrl: string, signal?: AbortSignal) {
    return this.fetchWrapper(searchUrl, { signal }, !signal);
  }

  public getPostNavigation(
    postId: number,
    params?: YpPostNavigationRequest
  ) {
    const searchParams = new URLSearchParams();

    if (params?.filter) {
      searchParams.set("filter", params.filter);
    }
    if (params?.status) {
      searchParams.set("status", params.status);
    }
    if (params?.categoryId !== undefined) {
      searchParams.set("categoryId", `${params.categoryId}`);
    }
    if (params?.randomSeed !== undefined) {
      searchParams.set("randomSeed", `${params.randomSeed}`);
    }

    const queryString = searchParams.toString();

    return this.fetchWrapper(
      this.baseUrlPath +
        `/posts/${postId}/navigation` +
        (queryString ? `?${queryString}` : "")
    );
  }

  public getPost(postId: number, requireSuccess = false) {
    return this.fetchWrapper(
      this.baseUrlPath + `/posts/${postId}`,
      requireSuccess ? { cache: "no-store", redirect: "error" } : {},
      !requireSuccess, undefined, requireSuccess
    );
  }

  public getGroup(groupId: number) {
    return this.fetchWrapper(this.baseUrlPath + `/groups/${groupId}`);
  }

  public endorsePost(
    postId: number, method: string, body: Record<string, unknown>, ownerId: number, groupId: number
  ) {
    return this.fetchWrapper(
      this.baseUrlPath + `/pending/posts/${postId}/endorse`,
      {
        method, redirect: "error",
        headers: { "Content-Type": "application/json", ...submissionHeaders(ownerId, groupId) },
        body: JSON.stringify(body),
      },
      false
    );
  }

  public getHasNonOpenPosts(groupId: number) {
    return this.fetchWrapper(
      this.baseUrlPath + `/groups/${groupId}/checkNonOpenPosts`
    );
  }

  public getHelpPages(collectionType: string, collectionId: number) {
    return this.fetchWrapper(
      this.baseUrlPath +
      `/${YpServerApi.transformCollectionTypeToApi(
        collectionType
      )}/${collectionId}/pages`
    );
  }

  public getTranslation(translateUrl: string, signal?: AbortSignal) {
    return this.fetchWrapper(translateUrl, { signal }, !signal);
  }

  public getTranslatedRegistrationQuestions(groupId: number, targetLanguage: string, signal?: AbortSignal) {
    return this.fetchWrapper(
      this.baseUrlPath +
      `/groups/${groupId}/translatedRegistrationQuestions?targetLanguage=${encodeURIComponent(targetLanguage)}`,
      { signal }, false
    );
  }

  public sendRegistrationQuestions(
    registrationAnswers: Array<Record<string, string>>
  ) {
    return this.fetchWrapper(
      this.baseUrlPath + `/users/setRegistrationAnswers`,
      {
        method: "PUT",
        body: JSON.stringify({
          registration_answers: registrationAnswers,
        }),
      },
      true
    );
  }

  public savePostTranscript(postId: number, body: Record<string, unknown>) {
    return this.fetchWrapper(
      this.baseUrlPath + `/posts/${postId}/editTranscript`,
      {
        method: 'PUT',
        body: JSON.stringify(body),
      },
      false
    );
  }

  public getPostTranscriptStatus(groupId: number, tabName: string | undefined) {
    return this.fetchWrapper(
      this.baseUrlPath + `/groups/${groupId}/categories_count/${tabName}`
    );
  }

  public addPoint(groupId: number, body: Record<string, unknown>, ownerId: number) {
    return this.fetchWrapper(
      this.baseUrlPath + `/pending/points/${groupId}`,
      {
        method: "POST", redirect: "error",
        headers: { "Content-Type": "application/json", ...submissionHeaders(ownerId, groupId) },
        body: JSON.stringify(body),
      },
      false
    );
  }

  public completeMediaPoint(mediaType: string, pointId: number, body: Record<string, unknown>) {
    return this.fetchWrapper(
      this.baseUrlPath + `/${mediaType}/${pointId}/completeAndAddToPoint`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      false
    );
  }

  public completeMediaPointLoggedIn(mediaType: string, pointId: number, body: Record<string, unknown>) {
    return this.fetchWrapper(
      this.baseUrlPath + `/${mediaType}/${pointId}/completeAndAddToPointLoggedIn`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      false
    );
  }

  public completeMediaPost(
    mediaType: string,
    method: string,
    postId: number,
    body: Record<string, unknown>
  ) {
    const path = `/${mediaType}/${postId}/completeAndAddToPost`;
    // Audio returns sendStatus(200), while video returns the attached ID.
    if (mediaType === "audios" && method === "PUT") {
      return this.writeWithAcknowledgement(path, method, body);
    }
    return this.fetchWrapper(
      this.baseUrlPath + path,
      { method, body: JSON.stringify(body), redirect: "error" },
      false, undefined, true
    );
  }

  public getPoints(postId: number, countOnly = false) {
    const path = this.baseUrlPath + `/posts/${postId}/points`;
    return countOnly
      ? this.fetchWrapper(path + "?countOnly=true", { cache: "no-store", redirect: "error" }, false)
      : this.fetchWrapper(path);
  }

  public getMorePoints(postId: number, offsetUp: number, offsetDown: number) {
    return this.fetchWrapper(
      this.baseUrlPath +
      `/posts/${postId}/points?offsetUp=${offsetUp}&offsetDown=${offsetDown}`
    );
  }

  public getNewPoints(postId: number, latestPointCreatedAt: Date) {
    return this.fetchWrapper(
      this.baseUrlPath +
      `/posts/${postId}/newPoints?latestPointCreatedAt=${latestPointCreatedAt}`
    );
  }

  public getSurveyTranslations(post: YpPostData, language: string, signal?: AbortSignal) {
    return this.fetchWrapper(
      this.baseUrlPath +
      `/posts/${post.id}/translatedSurvey?targetLanguage=${encodeURIComponent(language)}&groupId=${post.Group.id}`,
      { signal }, false
    );
  }

  public getSurveyQuestionsTranslations(group: YpGroupData, language: string, signal?: AbortSignal) {
    return this.fetchWrapper(
      this.baseUrlPath +
      `/groups/${group.id}/translatedSurveyQuestions?targetLanguage=${encodeURIComponent(language)}`,
      { signal }, false
    );
  }

  public getVideoFormatsAndImages(videoId: number) {
    return this.fetchWrapper(
      this.baseUrlPath + `/videos/${videoId}/formatsAndImages`
    );
  }

  public getGroupConfiguration(groupId: number, requireSuccess = false) {
    return this.fetchWrapper(
      this.baseUrlPath + `/groups/${groupId}/configuration`,
      { cache: 'no-store', redirect: 'error' },
      !requireSuccess, undefined, requireSuccess
    );
  }


  public setVideoCover(videoId: number, body: Record<string, unknown>) {
    return this.fetchWrapper(
      this.baseUrlPath + `/videos/${videoId}/setVideoCover`,
      {
        method: 'PUT',
        body: JSON.stringify(body),
      },
      false
    );
  }

  public getTranscodingJobStatus(mediaType: string, mediaId: number, jobId: string) {
    return this.fetchWrapper(
      this.baseUrlPath + `/${mediaType}/${mediaId}/getTranscodingJobStatus`,
      {
        method: 'PUT',
        body: JSON.stringify({ jobId }),
      },
    );
  }

  public startTranscoding(
    mediaType: string,
    mediaId: number,
    startType: string,
    body: Record<string, unknown>
  ) {
    return this.fetchWrapper(
      this.baseUrlPath + `/${mediaType}/${mediaId}/${startType}`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      false
    );
  }

  public createPresignUrl(mediaUrl: string, body = {}) {
    return this.fetchWrapper(
      mediaUrl,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      false
    );
  }

  public updatePoint(pointId: number, body: Record<string, unknown>) {
    return this.fetchWrapper(
      this.baseUrlPath + `/points/${pointId}`,
      {
        method: 'PUT',
        body: JSON.stringify(body),
      },
      false
    );
  }

  public updatePointAdminComment(groupId: number, pointId: number, body: Record<string, unknown>) {
    return this.fetchWrapper(
      this.baseUrlPath + `/groups/${groupId}/${pointId}/adminComment`,
      {
        method: 'PUT',
        body: JSON.stringify(body),
      },
      false
    );
  }

  public deletePoint(pointId: number) {
    return this.fetchWrapper(
      this.baseUrlPath + `/points/${pointId}`,
      {
        method: 'DELETE',
        body: JSON.stringify({}),
      },
      false
    );
  }

  public checkPointTranscriptStatus(type: string, pointId: number) {
    return this.fetchWrapper(this.baseUrlPath + `/points/${pointId}/${type}`);
  }

  public registerUser(body: Record<string, unknown>) {
    return this.fetchWrapper(
      this.baseUrlPath + `/users/register`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      false,
      "login"
    );
  }

  public async registerAnonymously(body: Record<string, unknown>) {
    return this.fetchWrapper(
      this.baseUrlPath + `/users/register_anonymously`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
      false
    );
  }

  public loginUser(body: Record<string, unknown>) {
    return this.fetchWrapper(
      this.baseUrlPath + `/users/login`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      false,
      "login"
    );
  }

  public getAoiTotalStats(domainId: number): Promise<AoiSiteStats> {
    return this.fetchWrapper(
      `/api/allOurIdeas/${domainId}/getAoiSiteStats`
    ) as unknown as any;
  }

  public submitForm(
    url: string,
    method: string,
    headers: Record<string, string>,
    body: string,
    postOwnerId?: number
  ) {
    if (postOwnerId != null) {
      if (method !== "POST" || !/^\/posts\/[1-9]\d*$/.test(url)) throw new Error("Unexpected idea submission");
      url = "/pending" + url;
      headers = { ...headers, ...submissionHeaders(postOwnerId) };
    }
    return this.fetchWrapper(
      this.baseUrlPath + url,
      {
        method, headers, body,
        redirect: postOwnerId != null ? "error" : "follow",
      },
      false,
      "formError"
    );
  }

  public getSurveyGroup(surveyGroupId: number, signal?: AbortSignal) {
    return this.fetchWrapper(
      this.baseUrlPath + `/groups/${surveyGroupId}/survey`, { signal }, false
    );
  }

  public postSurvey(surveyGroupId: number, body: Record<string, unknown>, owner: number | "anonymous") {
    return this.writeWithAcknowledgement(
      `/pending/groups/${surveyGroupId}/survey`, "POST", body, submissionHeaders(owner)
    );
  }

  // These endpoints use Express sendStatus(200). A login or proxy page
  // cannot confirm a write, even if its final HTTP status is successful.
  private async writeWithAcknowledgement(
    path: string, method: "POST" | "PUT" | "DELETE", body: Record<string, unknown>,
    headers: Record<string, string> = {}
  ) {
    if (!navigator.onLine) return false;
    const response = await fetch(this.baseUrlPath + path, {
      method,
      headers: { "Content-Type": "application/json", ...headers },
      redirect: "error",
      body: JSON.stringify(body),
    });
    const type = response.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
    return response.status === 200 && !response.redirected && type === "text/plain" &&
      (await response.text()).trim() === "OK";
  }

  public deleteActivity(
    type: string,
    collectionId: number,
    activityId: number
  ) {
    return this.fetchWrapper(
      this.baseUrlPath +
      `/${type}/${collectionId}/${activityId}/delete_activity`,
      {
        method: 'DELETE',
        body: JSON.stringify({}),
      },
      false
    );
  }

  public getAcActivities(url: string) {
    return this.fetchWrapper(url);
  }

  public getRecommendations(typeName: string, typeId: number) {
    return this.fetchWrapper(
      this.baseUrlPath + `/recommendations/${typeName}/${typeId}`
    );
  }

  public setNotificationsAsViewed(body: Record<string, unknown>) {
    return this.fetchWrapper(
      this.baseUrlPath + `/notifications/setIdsViewed`,
      {
        method: 'PUT',
        body: JSON.stringify(body),
      },
      false
    );
  }

  public setNotificationsAllAsViewed() {
    return this.fetchWrapper(
      this.baseUrlPath + `/notifications/markAllViewed`,
      {
        method: 'PUT',
        body: JSON.stringify({}),
      },
      false
    );
  }

  public getAcNotifications(url: string) {
    return this.fetchWrapper(url);
  }

  public getComments(type: string, pointId: number) {
    return this.fetchWrapper(this.baseUrlPath + `/${type}/${pointId}/comments`);
  }

  public getCommentsCount(type: string, pointId: number) {
    return this.fetchWrapper(
      this.baseUrlPath + `/${type}/${pointId}/commentsCount`
    );
  }

  public postComment(type: string, id: number, body: Record<string, unknown>) {
    return this.writeWithAcknowledgement(`/${type}/${id}/comment`, "POST", body);
  }

  public setPointQuality(pointId: number, method: string, body: Record<string, unknown>) {
    return this.fetchWrapper(
      this.baseUrlPath + `/points/${pointId}/pointQuality`,
      {
        method: method,
        body: JSON.stringify(body),
      },
      false
    );
  }

  public postNewsStory(url: string, body: Record<string, unknown>) {
    // Group news returns the point ID. Post, community and domain news
    // return sendStatus(200), just like point and image comments.
    if (body.group_id == null) {
      return this.writeWithAcknowledgement(url.slice(this.baseUrlPath.length), "POST", body);
    }
    return this.fetchWrapper(
      url,
      { method: "POST", body: JSON.stringify(body), redirect: "error" },
      false, undefined, true
    );
  }

  public pointUrlPreview(urlParams: string) {
    return this.fetchWrapper(
      this.baseUrlPath + `/points/url_preview?${urlParams}`
    );
  }

  public disconnectSamlLogin() {
    return this.fetchWrapper(
      this.baseUrlPath + '/users/disconnectSamlLogin',
      {
        method: 'DELETE',
        body: JSON.stringify({}),
      },
      false
    );
  }

  public disconnectFacebookLogin() {
    return this.fetchWrapper(
      this.baseUrlPath + '/users/disconnectFacebookLogin',
      {
        method: 'DELETE',
        body: JSON.stringify({}),
      },
      false
    );
  }

  public deleteUser() {
    return this.fetchWrapper(
      this.baseUrlPath + '/users/delete_current_user',
      {
        method: 'DELETE',
        body: JSON.stringify({}),
      },
      false
    );
  }

  public anonymizeUser() {
    return this.fetchWrapper(
      this.baseUrlPath + '/users/anonymize_current_user',
      {
        method: 'DELETE',
        body: JSON.stringify({}),
      },
      false
    );
  }

  public resetPassword(token: string, body: Record<string, unknown>) {
    return this.fetchWrapper(
      this.baseUrlPath + `/users/reset/${token}`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      false
    );
  }

  public setEmail(body: Record<string, unknown>) {
    return this.fetchWrapper(
      this.baseUrlPath + `/users/missingEmail/setEmail`,
      {
        method: 'PUT',
        body: JSON.stringify(body),
      },
      false
    );
  }

  public linkAccounts(body: Record<string, unknown>) {
    return this.fetchWrapper(
      this.baseUrlPath + `/users/missingEmail/linkAccounts`,
      {
        method: 'PUT',
        body: JSON.stringify(body),
      },
      false
    );
  }

  public confirmEmailShown() {
    return this.fetchWrapper(
      this.baseUrlPath + `/users/missingEmail/emailConfirmationShown`,
      {
        method: 'PUT',
        body: JSON.stringify({}),
      },
      false,
      'forgotPassword'
    );
  }

  public forgotPassword(body: Record<string, unknown>) {
    return this.fetchWrapper(
      this.baseUrlPath + `/users/forgot_password`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      false
    );
  }

  public acceptInvite(token: string) {
    return this.fetchWrapper(
      this.baseUrlPath + `/users/accept_invite/${token}`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      },
      false,
      'acceptInvite'
    );
  }

  public getInviteSender(token: string) {
    return this.fetchWrapper(
      this.baseUrlPath + `/users/get_invite_info/${token}`,
      { method: 'GET' },
      false,
      'acceptInvite'
    );
  }

  public getPostLocations(type: string, id: number, signal?: AbortSignal) {
    return this.fetchWrapper(
      this.baseUrlPath + `/${type}/${id}/post_locations`,
      { signal }, !signal, undefined, !!signal
    );
  }

  public hasAutoTranslation() {
    return this.fetchWrapper(
      this.baseUrlPath + `/users/has/AutoTranslation`
    );
  }

  public apiAction(url: string, method: string, body: Record<string, unknown>) {
    return this.fetchWrapper(
      url,
      {
        method: method,
        body: JSON.stringify(body),
      },
      false
    );
  }

  public getImages(postId: number) {
    return this.fetchWrapper(
      this.baseUrlPath + `/images/${postId}/user_images`
    );
  }

  public postRating(postId: number, ratingIndex: number, body: Record<string, unknown>) {
    return this.fetchWrapper(
      this.baseUrlPath + `/ratings/${postId}/${ratingIndex}`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      false
    );
  }

  public deleteRating(postId: number, ratingIndex: number) {
    return this.writeWithAcknowledgement(`/ratings/${postId}/${ratingIndex}`, "DELETE", {});
  }
}
