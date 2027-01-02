import { html, css, nothing } from "lit";
import { property, customElement, state } from "lit/decorators.js";
import "@material/web/button/filled-button.js";
import "@material/web/button/text-button.js";
import { YpBaseElement } from "../common/yp-base-element.js";
import "../yp-magic-text/yp-magic-text.js";
import type { StructuredDraftAnswer, YpStructuredQuestionEdit } from "./yp-structured-question-edit.js";
import "./yp-structured-question-edit.js";
import { YpAccessHelpers } from "../common/YpAccessHelpers.js";
import { YpSurveyHelpers } from "./YpSurveyHelpers.js";

type SurveyDraft = { storage: Storage; key: string; value: string | null; answers: StructuredDraftAnswer[] };
type SurveySubmission = { draft?: SurveyDraft; result: Promise<boolean> };

// The same route can return with a new group object or a new element. Only
// share in-flight requests within this tab, never replay one from storage.
const pendingSurveys = new Map<string, SurveySubmission>();

@customElement("yp-survey-group")
export class YpSurveyGroup extends YpBaseElement {
  @property({ type: Number })
  surveyGroupId: number | undefined;

  @property({ type: String })
  surveySubmitError: string | undefined;

  @property({ type: Boolean })
  surveyCompleted = false;

  @property({ type: Boolean })
  submitHidden = false;

  @property({ type: Object })
  surveyGroup: YpGroupData | undefined;

  @property({ type: Array })
  structuredQuestions: Array<YpStructuredQuestionData> | undefined;

  @property({ type: Array })
  structuredAnswers: StructuredDraftAnswer[] | undefined;

  @property({ type: Array })
  initiallyLoadedAnswers: StructuredDraftAnswer[] | undefined;

  liveQuestionIds: Array<number> = [];

  // An ID alone cannot identify the originating field when it occurs twice.
  uniqueIdsToElementIndexes: Record<string, number | null> = Object.create(null);

  liveUniqueIds: Array<string> = [];

  liveUniqueIdsAll: Array<{ uniqueId: string; atIndex: number }> = [];

  @state() private submission?: SurveySubmission;
  private get sending() { return !!this.submission; }
  @state() private loadFailed = false;
  private request?: AbortController;
  private owner?: number;
  private anonymousOwner = false;

  private get surveyUser() {
    return window.appUser?.user ?? window.appGlobals.currentAnonymousUser;
  }

  private get sameOwner() {
    const user = this.surveyUser;
    return this.owner === user?.id && this.anonymousOwner === !!user?.profile_data?.isAnonymousUser;
  }

  protected override willUpdate(changed: Map<PropertyKey, unknown>) {
    super.willUpdate(changed);
    if (changed.has("surveyGroupId")) void this._getSurveyGroup();
  }

  override connectedCallback() {
    super.connectedCallback();
    this.addListener("yp-goto-next-index", this._goToNextIndex);
    this.addListener("yp-answer-content-changed", this.onAnswerChange);
    this.addListener("yp-answer-content-changed-debounced", this._saveState);
    this.addGlobalListener("yp-logged-in", this.accountChanged);
    if (this.hasUpdated && (!this.sameOwner || !this.surveyGroup)) {
      void this._getSurveyGroup();
    }
  }

  override disconnectedCallback() {
    this.request?.abort();
    if (this.dirty) this.persistDraft();
    super.disconnectedCallback();
  }

  private accountChanged = () => {
    if (!this.sameOwner) void this._getSurveyGroup();
  };

  static override get styles() {
    return [
      super.styles,
      css`
        :host { display: block; width: 100%; overflow-wrap: anywhere; }
        [hidden] { display: none !important; }
        .surveyContainer {
          margin: 0 auto;
          box-sizing: border-box;
          max-width: 864px;
          padding: 0 clamp(16px, 4vw, 32px) 64px;
        }
        #submitButton { margin-top: 24px; }
        [role="alert"] { color: var(--md-sys-color-error); }
        .surveyCompleted {
          font-size: 1.5rem;
          padding: clamp(16px, 8vw, 80px);
          text-align: center;
        }
      `,
    ];
  }

  override render() {
    if (this.loadFailed) {
      return html`<div class="surveyContainer">
        <p role="alert">${this.t("featureLoadError")}</p>
        <md-text-button @click=${this._getSurveyGroup}>${this.t("retryAction")}</md-text-button>
      </div>`;
    }
    if (!this.surveyGroup) {
      return this.surveyGroupId ? html`<p role="status">${this.t("Loading")}</p>` : nothing;
    }
    if (this.surveyCompleted) {
      const thanks = this.surveyGroup.configuration.customThankYouTextNewPosts;
      return html`<div role="status" class="surveyCompleted">
        ${thanks ? html`
          <yp-magic-text id="customThankYouTextNewPostsId" textOnly
            .contentId=${this.surveyGroup.id} .content=${thanks}
            .contentLanguage=${this.surveyGroup.language}
            textType="customThankYouTextNewPosts"></yp-magic-text>
        ` : this.t("thankYouForCompletingTheSurvey")}
      </div>`;
    }
    return html`
      <div class="surveyContainer">
        <div id="surveyContainer" .inert=${this.sending} aria-busy=${this.sending ? "true" : "false"}>
          ${this.structuredQuestions?.map((question, index) => html`
            <yp-structured-question-edit
              .index=${index} id="structuredQuestionContainer_${index}"
              .structuredAnswers=${this.initiallyLoadedAnswers} .question=${question}
              .isLastRating=${this._isLastRating(index)}
              .isFirstRating=${this._isFirstRating(index)}
            ></yp-structured-question-edit>
          `)}
        </div>
        ${this.surveySubmitError
          ? html`<p role="alert">${this.t(this.surveySubmitError)}</p>` : nothing}
        <div class="layout horizontal center-center" ?hidden=${this.submitHidden}>
          <md-filled-button id="submitButton" .disabled=${this.sending} @click=${this._submit}>
            ${this.t(this.sending ? "surveySending" : "submitSurvey")}
          </md-filled-button>
        </div>
      </div>`;
  }

  _isLastRating(index: number) {
    return this.structuredQuestions?.[index].subType === "rating" &&
      this.structuredQuestions[index + 1]?.subType !== "rating";
  }

  _isFirstRating(index: number) {
    return this.structuredQuestions?.[index].subType === "rating" &&
      this.structuredQuestions[index - 1]?.subType !== "rating";
  }

  private get editors() {
    return Array.from(this.renderRoot.querySelectorAll<YpStructuredQuestionEdit>(
      "yp-structured-question-edit"
    ));
  }

  // Recalculate from visible radio choices, including after restoring a draft.
  // Branches can overlap and a skipped question must never hide another one.
  private updateBranches() {
    const editors = this.editors;
    let until = 0;
    editors.forEach((editor, index) => {
      editor.hidden = index < until;
      if (editor.hidden || editor.questionType !== "radios") return;
      const target = editor.selectedSkipTarget?.replace(/]/g, "");
      if (!target) return;
      let to = editors.findIndex(({ question }, i) => i > index && question.uniqueId === target);
      if (to < 0) {
        to = editors.findIndex(({ question }, i) => i > index && question.uniqueId === target + "a");
        // A multipart section can start with unnumbered instructions before 4a.
        if (to > index + 1) {
          const previous = editors[to - 1].question;
          if (!previous.uniqueId && !YpSurveyHelpers.isAnswerQuestion(previous)) to--;
        }
      }
      if (to > index) until = to;
    });
  }

  _goToNextIndex(event: CustomEvent) {
    const editors = this.editors;
    const index = this.liveQuestionIds.find(i => i > event.detail.currentIndex && !editors[i]?.hidden);
    if (index == null) return;
    const next = editors[index];
    next?.scrollIntoView({ block: "center", inline: "nearest",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
    next?.focus();
  }

  private get visibleFields() {
    const editors = this.editors;
    return this.liveQuestionIds.map(i => editors[i]).filter(editor => editor && !editor.hidden);
  }

  private collectAnswers<T extends StructuredDraftAnswer>(
    fields: YpStructuredQuestionEdit[],
    read: (editor: YpStructuredQuestionEdit) => T | undefined
  ): T[] {
    return fields.flatMap(editor => {
      const answer = read(editor);
      if (!answer) return [];
      // Branches and optional fields can omit earlier occurrences of this ID.
      return this.uniqueIdsToElementIndexes[answer.uniqueId] === null
        ? { ...answer, questionIndex: editor.index } : answer;
    });
  }

  _serializeAnswers() {
    this.structuredAnswers = this.collectAnswers(this.visibleFields, editor =>
      YpSurveyHelpers.hasPasswordField(editor.question) ? undefined : editor.getDraftAnswer());
  }

  private get current() {
    return this.surveyGroup && this.surveyGroup.id === this.surveyGroupId && this.sameOwner;
  }

  async _submit() {
    const group = this.surveyGroup;
    if (!this.isConnected || !group || !this.current || this.sending || this.surveyCompleted) return;
    this.updateBranches();
    const fields = this.visibleFields;
    const invalid = fields.find(editor => !editor.checkValidity());
    fields.forEach(editor => editor.classList.toggle("error", editor === invalid));
    if (invalid) {
      this.surveySubmitError = "form.invalid";
      invalid.focus();
      return;
    }

    if (!navigator.onLine) {
      this._saveState();
      this.surveySubmitError = "youAreOfflineCantSend";
      return;
    }
    const key = this.submissionKey(group.id);
    const draft = this.persistDraft(crypto.getRandomValues(new Uint32Array(3)).join("-"));
    const submission = { draft, result: this.sendSurvey(group.id, fields, draft) };
    pendingSurveys.set(key, submission);
    try {
      await this.followSubmission(submission);
    } finally {
      if (pendingSurveys.get(key) === submission) pendingSurveys.delete(key);
    }
  }

  private submissionKey(id: number) {
    const user = this.surveyUser;
    return `${user?.profile_data?.isAnonymousUser ? "guest" : "user"}-${user?.id ?? "anonymous"}-${id}`;
  }

  private async followSubmission(submission: SurveySubmission) {
    this.submission = submission;
    this.surveySubmitError = undefined;
    const confirmed = await submission.result;
    if (this.submission !== submission) return;
    this.submission = undefined;
    if (!this.current) return;
    if (confirmed) this.surveyCompleted = true;
    else this.surveySubmitError = "submissionFailed";
  }

  private async sendSurvey(id: number, fields: YpStructuredQuestionEdit[], draft?: SurveyDraft) {
    let confirmed = false;
    try {
      confirmed = await window.serverApi.postSurvey(id, {
        // Only the API uses comma-delimited checkboxes. Keep the saved draft
        // lossless if submission fails or the response is lost.
        structuredAnswers: this.collectAnswers(fields, editor => editor.getAnswer(true)),
      }, this.owner ?? "anonymous");
    } catch {
      // A failed submission remains available for an explicit retry.
    }
    if (draft) this.finishDraft(draft, confirmed);
    return confirmed;
  }

  private dirty = false;

  private onAnswerChange(event: Event) {
    if (!this.current || this.sending || this.surveyCompleted) return;
    this.dirty = true;
    this.submitHidden = false;
    const editor = event.composedPath()[0] as YpStructuredQuestionEdit;
    if (editor.questionType === "radios") this.updateBranches();
    if (this.surveySubmitError === "form.invalid") {
      this.surveySubmitError = undefined;
      editor.classList.remove("error");
    }
  }

  private get draftKey() {
    return `yp-survey-v2-${this.owner ?? "anonymous"}-${this.surveyGroup!.id}`;
  }

  private get draftStorage() {
    return this.owner == null || this.anonymousOwner ? sessionStorage : localStorage;
  }

  _saveState() {
    if (this.current) return this.persistDraft();
    return undefined;
  }

  private persistDraft(revision?: string) {
    if (!this.surveyGroup || this.sending || this.surveyCompleted) return;
    this._serializeAnswers();
    this.dirty = false;
    try {
      const storage = this.draftStorage;
      const key = this.draftKey;
      // A fresh draft can contain exactly the same answers. Tag only the
      // pending copy, keeping the revision out of the submitted answers.
      const answers = this.structuredAnswers ?? [];
      const value = JSON.stringify(revision ? { revision, answers } : answers);
      storage.setItem(key, value);
      return { storage, key, value, answers };
    } catch {
      // Storage can be denied. The live form still works.
      return;
    }
  }

  private finishDraft(draft: SurveyDraft, confirmed: boolean) {
    try {
      const { storage, key, value, answers } = draft;
      if (storage.getItem(key) !== value) return;
      // A view already loading this draft can finish after the response.
      // Keep the exact storage value that it should see in either case.
      const next = confirmed ? null : JSON.stringify(answers);
      if (next === null) storage.removeItem(key);
      else storage.setItem(key, next);
      draft.value = next;
    } catch {
      // A storage failure must not turn a confirmed post into a retry.
    }
  }

  _checkAndLoadState() {
    try {
      const storage = this.draftStorage;
      const key = this.draftKey;
      const raw = storage.getItem(key);
      if (raw === null) return null;
      const stored = JSON.parse(raw);
      // An interrupted submission can leave a tagged draft after a reload.
      const answers: unknown = Array.isArray(stored) ? stored : stored?.answers;
      if (!Array.isArray(answers)) return undefined;
      const safe = answers.filter(answer => {
        if (typeof answer?.uniqueId !== "string") return false;
        // Old drafts only have an ID. Discard ambiguous entries instead of
        // guessing which question (possibly a password) produced the value.
        const index = answer.questionIndex ?? this.uniqueIdsToElementIndexes[answer.uniqueId];
        if (!Number.isSafeInteger(index)) return false;
        const question = this.structuredQuestions?.[index];
        if (!question || question.uniqueId !== answer.uniqueId || !YpSurveyHelpers.isAnswerQuestion(question) ||
            YpSurveyHelpers.hasPasswordField(question)) return false;
        if (!Array.isArray(answer.value)) return ["string", "number", "boolean"].includes(typeof answer.value);
        return YpSurveyHelpers.questionType(question) === "checkboxes" &&
          answer.value.every((choice: unknown) => typeof choice === "string");
      });
      this.initiallyLoadedAnswers = this.structuredAnswers = safe;
      // Clean older copies without replacing edits made in another tab.
      if (safe.length !== answers.length && storage.getItem(key) === raw) {
        storage.setItem(key, JSON.stringify(safe));
      }
      return raw;
    } catch {
      // Invalid or unavailable browser storage should not prevent a fresh survey.
      return undefined;
    }
  }

  async _getSurveyGroup() {
    const id = this.surveyGroupId;
    // The route or user may already have changed. The mounted fields,
    // surveyGroup and owner still belong to the outgoing draft.
    if (this.dirty) this.persistDraft();
    this.request?.abort();
    this.surveyGroup = this.structuredQuestions = this.structuredAnswers = this.initiallyLoadedAnswers = undefined;
    this.surveySubmitError = undefined;
    this.submission = undefined;
    this.loadFailed = this.surveyCompleted = this.dirty = false;
    if (!id || !this.isConnected) return;

    const { signal } = this.request = new AbortController();
    const enteringKey = this.submissionKey(id);
    const entering = pendingSurveys.get(enteringKey);
    try {
      const app = window.appUser;
      // Leaving an anonymous group can deactivate a guest locally while
      // the server still has that guest's numbered session.
      if (!this.surveyUser) {
        await app.verifySurveySession(signal);
        // Setting the signed-in user may have started a replacement load.
        if (signal.aborted || this.surveyGroupId !== id) return;
      }
      // Keep the storage choice with the draft, even if the profile changes in place.
      const user = this.surveyUser;
      this.owner = user?.id;
      this.anonymousOwner = !!user?.profile_data?.isAnonymousUser;
      const result = await window.serverApi.getSurveyGroup(id, signal);
      if (signal.aborted || this.surveyGroupId !== id || !this.sameOwner) return;
      const group: YpGroupData = result?.surveyGroup ?? result;
      const questions = group?.configuration?.structuredQuestionsJson;
      if (group?.id !== id || !Array.isArray(questions) || !questions.length) {
        this.loadFailed = true;
        return;
      }
      this.surveyGroup = { ...group, configuration:
        window.appGlobals.overrideGroupConfigIfNeeded(id, group.configuration) };
      this.structuredQuestions = questions;
      this.liveQuestionIds = [];
      this.liveUniqueIds = [];
      this.liveUniqueIdsAll = [];
      this.uniqueIdsToElementIndexes = Object.create(null);
      questions.forEach((question, index) => {
        const { uniqueId } = question;
        if (!uniqueId || !YpSurveyHelpers.isAnswerQuestion(question)) return;
        this.liveQuestionIds.push(index);
        this.uniqueIdsToElementIndexes[uniqueId] = uniqueId in this.uniqueIdsToElementIndexes ? null : index;
        this.liveUniqueIds.push(uniqueId);
        this.liveUniqueIdsAll.push({ uniqueId, atIndex: index });
      });
      const restored = this._checkAndLoadState();
      const key = this.submissionKey(id);
      const pending = pendingSurveys.get(key) ?? (key === enteringKey ? entering : undefined);
      if (pending && (pending.draft ? pending.draft.value === restored : restored == null)) {
        void this.followSubmission(pending);
      }
      this.refresh();
      await this.updateComplete;
      if (!signal.aborted) this.updateBranches();
    } catch {
      if (!signal.aborted && this.surveyGroupId === id) this.loadFailed = true;
    }
  }

  refresh() {
    if (this.surveyGroup) {
      if (this.surveyGroup.configuration.defaultLocale != null) {
        window.appGlobals.changeLocaleIfNeeded(
          this.surveyGroup.configuration.defaultLocale
        );
      }

      window.appGlobals.analytics.setCommunityAnalyticsTracker(
        this.surveyGroup.Community?.google_analytics_code
      );

      const { configuration, theme_id, Community: community } = this.surveyGroup;
      const domain = community?.Domain;
      const theme = window.appGlobals.theme;
      if (configuration.theme != null || configuration.themeOverrideColorPrimary != null) {
        theme.setTheme(theme_id, configuration);
      } else if (community?.configuration?.theme != null || community?.configuration?.themeOverrideColorPrimary) {
        theme.setTheme(community.theme_id, community.configuration);
      } else if (domain?.configuration?.theme != null) {
        theme.setTheme(domain.theme_id, domain.configuration);
      } else {
        // The survey endpoint supplies only the domain's ID, theme ID and name.
        theme.setTheme(1, {});
      }

      window.appGlobals.setAnonymousGroupStatus(this.surveyGroup);
      // Restoring a guest can synchronously start a new survey request.
      if (!this.current) return;
      window.appGlobals.setRegistrationQuestionGroup(this.surveyGroup);

      if (
        this.surveyGroup.configuration &&
        this.surveyGroup.configuration.disableFacebookLoginForGroup === true
      ) {
        window.appGlobals.disableFacebookLoginForGroup = true;
      } else {
        window.appGlobals.disableFacebookLoginForGroup = false;
      }

      if (
        this.surveyGroup.configuration &&
        this.surveyGroup.configuration.externalGoalTriggerUrl
      ) {
        window.appGlobals.externalGoalTriggerGroupId = this.surveyGroup.id;
      } else {
        window.appGlobals.externalGoalTriggerGroupId = undefined;
      }

      if (
        this.surveyGroup.Community &&
        this.surveyGroup.Community.configuration &&
        this.surveyGroup.Community.configuration.signupTermsPageId &&
        this.surveyGroup.Community.configuration.signupTermsPageId != -1
      ) {
        window.appGlobals.signupTermsPageId =
          this.surveyGroup.Community.configuration.signupTermsPageId;
      } else {
        window.appGlobals.signupTermsPageId = undefined;
      }

      if (
        this.surveyGroup.Community &&
        this.surveyGroup.Community.configuration &&
        this.surveyGroup.Community.configuration.customSamlDeniedMessage
      ) {
        window.appGlobals.currentSamlDeniedMessage =
          this.surveyGroup.Community.configuration.customSamlDeniedMessage;
      } else {
        window.appGlobals.currentSamlDeniedMessage = undefined;
      }

      if (
        this.surveyGroup.Community &&
        this.surveyGroup.Community.configuration &&
        this.surveyGroup.Community.configuration.customSamlLoginMessage
      ) {
        window.appGlobals.currentSamlLoginMessage =
          this.surveyGroup.Community.configuration.customSamlLoginMessage;
      } else {
        window.appGlobals.currentSamlLoginMessage = undefined;
      }

      window.appGlobals.currentGroup = this.surveyGroup;

      if (
        (this.surveyGroup.configuration &&
          this.surveyGroup.configuration.forceSecureSamlLogin &&
          !YpAccessHelpers.checkGroupAccess(this.surveyGroup)) ||
        (this.surveyGroup.Community &&
          this.surveyGroup.Community.configuration &&
          this.surveyGroup.Community.configuration.forceSecureSamlLogin &&
          !YpAccessHelpers.checkCommunityAccess(this.surveyGroup.Community))
      ) {
        window.appGlobals.currentForceSaml = true;
      } else {
        window.appGlobals.currentForceSaml = false;
      }
    }
  }
}
