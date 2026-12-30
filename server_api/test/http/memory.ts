import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Express } from "express";
import { AssistantMemoryController } from "../../src/agents/controllers/assistants/AssistantMemoryController.js";
import type { HttpFixture } from "../backendHttp.js";

export function mountMemory(app: Express) {
  const memory = new AssistantMemoryController();
  app.get("/assistants/:domainId/memory", memory.getMemory);
  app.put(
    "/assistants/:domainId/updateAssistantMemoryLoginStatus",
    memory.updateAssistantMemoryLoginStatus,
  );
  app.delete("/assistants/:domainId/chatlog", memory.clearChatLog);
}

export async function checkMemory({
  ctx,
  domain,
  user,
  request,
  redisClient,
}: HttpFixture) {
  await ctx.test(
    "anonymous memory becomes private on login and stays scoped to the domain",
    async () => {
      const uuid = randomUUID();
      const base = `/assistants/${domain.id}`;
      const key = `assistant:${domain.id}:${uuid}`;
      const path = base + "/memory?clientMemoryUuid=" + uuid;
      const guest = await request(path, "GET", undefined, false);
      assert.equal(guest.status, 200);
      assert.partialDeepStrictEqual(await guest.json(), {
        ownerUserId: null,
        redisKey: key,
        chatLog: [],
      });
      assert.equal(
        (
          await request(base + "/updateAssistantMemoryLoginStatus", "PUT", {
            clientMemoryUuid: uuid,
          })
        ).status,
        200,
      );
      const owner = await request(path);
      const memory = (await owner.json()) as YpBaseAssistantMemoryData;
      assert.equal(memory.ownerUserId, user.id);
      assert.equal(memory.currentUser?.id, user.id);
      assert.equal(memory.currentUser?.encrypted_password, undefined);
      assert.equal((await request(path, "GET", undefined, false)).status, 401);
      assert.equal(
        (await request(base + "/memory?clientMemoryUuid=bad")).status,
        400,
      );
      const other = await request(
        `/assistants/${domain.id + 1}/memory?clientMemoryUuid=${uuid}`,
        "GET",
        undefined,
        false,
      );
      assert.equal(other.status, 200);
      assert.partialDeepStrictEqual(await other.json(), { ownerUserId: null });
      await redisClient.setEx(
        key,
        60,
        JSON.stringify({ ...memory, ownerUserId: user.id + 1 }),
      );
      assert.equal((await request(path)).status, 403);
      await redisClient.setEx(
        key,
        60,
        JSON.stringify({ ...memory, chatLog: [{ message: "test" }] }),
      );
      assert.equal(
        (await request(base + "/chatlog", "DELETE", { clientMemoryUuid: uuid }))
          .status,
        200,
      );
      assert.partialDeepStrictEqual(JSON.parse((await redisClient.get(key))!), {
        chatLog: [],
        allChatLogs: [{ message: "test" }],
      });
    },
  );
}
