import "@material/web/dialog/dialog.js";
import "@material/web/button/filled-tonal-button.js";
import { css, html, nothing, type PropertyValues } from 'lit';
import { property, customElement, query, state } from 'lit/decorators.js';
import { YpBaseElementWithLogin } from '../../common/yp-base-element-with-login.js';

import '@material/web/fab/fab.js';
import './yp-new-campaign.js';
import './yp-campaign.js';
import { YpNewCampaign } from './yp-new-campaign.js';
import { YpCampaignApi } from './YpCampaignApi.js';
import type { MdDialog } from '@material/web/dialog/dialog.js';

@customElement('yp-campaign-manager')
export class YpCampaignManager extends YpBaseElementWithLogin {
  @property({ type: String })
  collectionType!: string;

  @property({ type: Number })
  collectionId!: number;

  @property({ type: Object })
  collection: YpCollectionData | undefined;

  @property({ type: Array })
  campaigns: YpCampaignData[] | undefined;

  @query('yp-new-campaign')
  private newCampaignElement!: YpNewCampaign;

  campaignApi: YpCampaignApi = new YpCampaignApi();

  campaignToDelete: number | undefined;

  @state() private deleting?: { id: number; collectionType: string; collectionId: number };
  @state() private deleteError?: string;
  @state() private error = false;
  private readonly activating = new Set<string>();
  // A list request can finish after a write it didn't observe. Only the latest
  // outstanding read needs to retain the confirmations received since it began.
  private pendingListUpdates?: Map<string, YpCampaignConfigurationData>;

  private campaignKey(id: YpCampaignData['id']) {
    return `${this.collectionType}/${this.collectionId}/${id}`;
  }

  override updated(changed: PropertyValues<this>) {
    super.updated(changed);
    if (changed.has('collectionId') || changed.has('collectionType')) {
      this.campaigns = undefined;
      this.cancelDeleteCampaign();
      this.newCampaignElement?.discard();
      if (this.collectionId && this.collectionType) void this.getCampaigns();
    }
  }

  newCampaign() {
    this.newCampaignElement.open();
  }

  getTrackingUrl(campaign: YpCampaignData, medium: string) {
    const url = new URL(`/${this.collectionType}/${this.collectionId}`, location.origin);
    url.search = new URLSearchParams({
      utm_source: campaign.configuration.utm_source,
      utm_medium: medium,
      utm_campaign: campaign.configuration.utm_campaign,
      utm_content: String(campaign.id),
    }).toString();
    return url.href;
  }

  private withTrackingUrls(campaign: YpCampaignData) {
    const configuration = campaign.configuration;
    return {
      ...campaign,
      configuration: {
        ...configuration,
        utm_content: String(campaign.id),
        mediums: configuration.mediums.map(medium => ({
          ...medium,
          finaUrl: medium.finaUrl || this.getTrackingUrl(campaign, medium.utm_medium),
        })),
      },
    };
  }

  async createCampaign(event: CustomEvent<YpNewCampaignData>) {
    const editor = this.newCampaignElement;
    if (!this.collection || editor.saving) return;
    const { collectionType, collectionId } = this;
    const current = () => this.isConnected && this.collectionType === collectionType && this.collectionId === collectionId;
    const data = event.detail;
    editor.saving = true;
    editor.saveFailed = false;
    try {
      // Persist the selected channels in the first write. If the link update
      // fails, links can be rebuilt from the saved campaign ID on next load.
      const created = await this.campaignApi.createCampaign(collectionType, collectionId, {
        configuration: {
          utm_campaign: data.name, utm_source: this.collection.name, audience: data.targetAudience,
          promotionText: data.promotionText, shareImageUrl: data.shareImageUrl,
          mediums: data.mediums.map(utm_medium => ({ utm_medium, active: false })),
        },
      }) as YpCampaignData | null;
      if (!current()) return;
      if (!created?.id || !Array.isArray(created.configuration?.mediums)) {
        editor.saveFailed = true;
        return;
      }
      editor.discard();
      const { configuration } = this.withTrackingUrls(created);
      const result = await this.campaignApi.updateCampaign(collectionType, collectionId, created.id, { configuration });
      if (!current()) return;
      await this.getCampaigns();
      if (current() && result?.id !== created.id) this.error = true;
    } catch {
      if (current()) editor.saveFailed = this.error = true;
    } finally {
      editor.saving = false;
    }
  }

  async campaignConfigurationUpdated(event: CustomEvent<{
    campaignId: number; medium: string; configuration: YpCampaignConfigurationData;
  }>) {
    const { campaignId, medium, configuration } = event.detail;
    const key = this.campaignKey(campaignId);
    if (this.activating.has(key) || !this.campaigns?.some(item => item.id === campaignId)) return;
    const { collectionType, collectionId } = this;
    const confirmed = (item?: YpCampaignData) => item?.id === campaignId &&
      Array.isArray(item.configuration?.mediums) &&
      item.configuration.mediums.some(entry => entry?.utm_medium === medium && entry.active === true);
    this.error = false;
    this.activating.add(key);
    this.requestUpdate();
    try {
      const updated = await this.campaignApi.updateCampaign(
        collectionType, collectionId, campaignId, { configuration }
      ).catch(() => undefined);
      if (!this.isConnected || this.collectionType !== collectionType ||
          this.collectionId !== collectionId) return;
      if (!updated?.error && !updated?.isError && confirmed(updated)) {
        this.pendingListUpdates?.set(key, updated.configuration);
        this.campaigns = this.campaigns?.map(item => item.id === campaignId
          ? this.withTrackingUrls({ ...item, configuration: updated.configuration }) : item);
      } else if (navigator.onLine) {
        // The write may have succeeded before the connection failed.
        const campaigns = await this.getCampaigns();
        if (campaigns && !campaigns.some(confirmed)) this.error = true;
      } else {
        this.error = true;
      }
    } finally {
      this.activating.delete(key);
      this.requestUpdate();
    }
  }

  async getCampaigns(): Promise<YpCampaignData[] | undefined> {
    const updates = new Map<string, YpCampaignConfigurationData>();
    this.pendingListUpdates = updates;
    const { collectionType, collectionId } = this;
    this.error = false;
    const campaigns = await this.campaignApi.getCampaigns(collectionType, collectionId).catch(() => undefined);
    if (updates !== this.pendingListUpdates) return;
    this.pendingListUpdates = undefined;
    if (!this.isConnected || collectionType !== this.collectionType || collectionId !== this.collectionId) return;
    if (!Array.isArray(campaigns)) {
      this.error = true;
      return;
    }
    this.campaigns = campaigns.map(campaign => {
      const configuration = updates.get(this.campaignKey(campaign.id));
      return this.withTrackingUrls(configuration ? { ...campaign, configuration } : campaign);
    });
    return this.campaigns;
  }

  async reallyDeleteCampaign() {
    const id = this.campaignToDelete;
    if (!id || this.deleting) return;
    const { collectionType, collectionId } = this;
    const operation = { id, collectionType, collectionId };
    this.deleting = operation;
    const current = () => this.isConnected && this.deleting === operation &&
      this.campaignToDelete === operation.id &&
      this.collectionType === operation.collectionType && this.collectionId === operation.collectionId;
    this.deleteError = undefined;
    try {
      // A lost response can follow a successful deletion. Recheck the list
      // before inviting the user to retry the same write.
      const deleted = await this.campaignApi.deleteCampaign(collectionType, collectionId, id).catch(() => false);
      if (!current()) return;
      const campaigns = navigator.onLine ? await this.getCampaigns() : undefined;
      if (!current()) return;
      if (campaigns ? !campaigns.some(campaign => campaign.id === id) : deleted === true) {
        this.cancelDeleteCampaign();
      } else {
        this.deleteError = navigator.onLine ? 'generalError' : 'youAreOfflineCantSend';
      }
    } finally {
      if (this.deleting === operation) this.deleting = undefined;
    }
  }

  deleteCampaign(event: CustomEvent<number>) {
    if (this.deleting) return;
    this.deleteError = undefined;
    this.campaignToDelete = event.detail;
    (this.$$('#deleteConfirmationDialog') as MdDialog).show();
  }

  cancelDeleteCampaign() {
    this.deleting = undefined;
    this.deleteError = undefined;
    this.campaignToDelete = undefined;
    (this.$$('#deleteConfirmationDialog') as MdDialog | null)?.close();
  }

  static override get styles() {
    return [
      super.styles,
      css`
        .mainContainer {
          width: 100%;
          margin-top: 32px;
        }

        @media (max-width: 1100px) {
          .mainContainer {
            width: 100%;
            max-width: calc(100vw - 80px);
          }
        }

        md-fab {
          margin-top: 32px;
          margin-bottom: 0;
        }

        .fabContainer {
          width: 1000px;
        }

        @media (max-width: 1100px) {
          .fabContainer {
            width: 100%;
          }
        }
      `,
    ];
  }

  renderDeleteConfirmationDialog() {
    return html`
      <md-dialog id="deleteConfirmationDialog" @cancel=${(event: Event) => {
        if (this.deleting) event.preventDefault();
        else this.cancelDeleteCampaign();
      }}>
        <div slot="headline">${this.t('reallyDeletePromotion')}</div>
        ${this.deleteError ? html`<div slot="content" role="alert">${this.t(this.deleteError)}</div>` : nothing}
        <md-text-button .disabled=${!!this.deleting}
          class="button"
          @click="${this.cancelDeleteCampaign}"
          slot="actions"
        >${this.t('cancel')}</md-text-button>
        <md-filled-tonal-button .disabled=${!!this.deleting}
          class="button okButton"
          @click="${this.reallyDeleteCampaign}"
          slot="actions"
        >${this.t(this.deleteError ? 'retryAction' : 'delete')}</md-filled-tonal-button>
      </md-dialog>
    `;
  }

  renderCampaign(campaign: YpCampaignData) {
    const activating = this.activating.has(this.campaignKey(campaign.id));
    return html`<yp-campaign
      .inert=${activating}
      aria-busy=${activating ? 'true' : 'false'}
      @configurationUpdated="${this.campaignConfigurationUpdated}"
      .campaignApi="${this.campaignApi}"
      @deleteCampaign="${this.deleteCampaign}"
      .collectionType="${this.collectionType}"
      .collection="${this.collection}"
      .collectionId="${this.collectionId}"
      .campaign="${campaign}"
    ></yp-campaign>`;
  }

  override render() {
    return html`
      ${this.error ? html`<div role="alert">${this.t('generalError')}</div>` : nothing}
      <yp-new-campaign
        .collectionType="${this.collectionType}"
        .collection="${this.collection}"
        .collectionId="${this.collectionId}"
        @save="${this.createCampaign}"
      ></yp-new-campaign>
      <div class="layout horizontal center-center fabContainer">
        <md-fab
          .label="${this.t('newTrackingPromotion')}"
          @click="${this.newCampaign}"
        ><md-icon slot="icon">add</md-icon></md-fab>
      </div>
      <div class="layout vertical start mainContainer">
        <div class="layout vertical">
          ${this.campaigns?.map(campaign => this.renderCampaign(campaign))}
        </div>
      </div>
      ${this.renderDeleteConfirmationDialog()}
    `;
  }
}
