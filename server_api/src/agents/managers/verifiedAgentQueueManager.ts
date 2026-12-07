import { AgentQueueManager } from "@policysynth/agents/operations/agentQueueManager.js";
import { redisOptions } from "../../utils/connectionPolicy.js";

export class VerifiedAgentQueueManager extends AgentQueueManager {
  override initializeRedis() {
    const url = process.env.REDIS_AGENT_URL || process.env.REDIS_URL || "redis://localhost:6379";
    const options = redisOptions(url);
    this.redisClient = this.runtime.createRedis("", {
      ...options, maxRetriesPerRequest: null,
    });
    this.redisClient.on("error", (error: Error) => this.logger.error("Agent Redis connection failed", error));
  }
}
