import type { Attributes, CreationAttributes } from "sequelize";
import { YpWorkflowConversation } from "../models/registry.js";

type Changes = Partial<
  Pick<Attributes<YpWorkflowConversation>, "agentProductId" | "configuration">
>;

export class WorkflowConversationManager {
  createWorkflowConversation(data: CreationAttributes<YpWorkflowConversation>) {
    return YpWorkflowConversation.create(data);
  }

  getWorkflowConversation(id: number) {
    return YpWorkflowConversation.findByPk(id);
  }

  async updateWorkflowConversation(id: number, updates: Changes) {
    const conversation = await this.getWorkflowConversation(id);
    if (!conversation) throw new Error("Workflow conversation not found");
    return conversation.update(updates);
  }

  async connectToWorkflowConversation(
    id: number,
    userId: number,
    connectionData: Record<string, unknown>
  ) {
    const conversation = await YpWorkflowConversation.findOne({
      where: { id, userId },
    });
    if (!conversation) return null;
    conversation.configuration = {
      ...conversation.configuration,
      ...connectionData,
    };
    await conversation.save();
    return conversation;
  }

  getWorkflowConversationsForUser(userId: number) {
    return YpWorkflowConversation.findAll({ where: { userId } });
  }

  async getRunningWorkflowConversationsForUser(userId: number) {
    const conversations = await this.getWorkflowConversationsForUser(userId);
    return conversations.filter((row) => row.configuration.running === true);
  }
}
