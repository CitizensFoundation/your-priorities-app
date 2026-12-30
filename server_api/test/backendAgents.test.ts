import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import { setImmediate } from "node:timers/promises";
import type { Response } from "express";
import type WebSocket from "ws";
import type { YpRequest } from "../src/httpTypes.js";
import { AssistantSessionController } from "../src/agents/controllers/assistants/AssistantSessionController.js";

function sessions() {
  const socket = new EventEmitter() as WebSocket;
  const clients = new Map([["client", socket]]);
  const destroyed: number[] = [];
  let nextId = 0;
  const pending = Promise.withResolvers<void>();
  let failVoice = false;
  const controller = new AssistantSessionController(
    clients,
    {
      async loadMemoryWithOwnership() {
        return { redisKey: "key", currentMode: "agent_selection_mode" };
      },
    },
    (_id, _clients, _redis, voice) => {
      const id = ++nextId;
      return {
        async initialize() {
          if (failVoice) throw Error("voice init failed");
        },
        async conversation() {
          assert.equal(voice, false);
          await pending.promise;
        },
        destroy() {
          destroyed.push(id);
        },
      };
    },
  );
  const req = {
    body: { wsClientId: "client", chatLog: [] },
    params: { domainId: "1" },
  } as unknown as YpRequest;
  const res = {
    statusCode: 0,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json() {},
  } as Response;
  return {
    controller,
    socket,
    req,
    res,
    destroyed,
    pending,
    failVoice() {
      failVoice = true;
    },
  };
}

test("late chat failures cannot destroy the new voice session", async () => {
  const { controller, socket, req, res, destroyed, pending } = sessions();
  await controller.sendChatMessage(req, res);
  assert.equal(res.statusCode, 200);
  await controller.startVoiceSession(req, res);
  assert.deepEqual(destroyed, [1]);
  pending.reject(Error("late failure"));
  await setImmediate();
  assert.deepEqual(destroyed, [1]);
  assert.equal(socket.listenerCount("close"), 1);
  assert.equal(socket.listenerCount("error"), 1);
  socket.emit("close");
  assert.deepEqual(destroyed, [1, 2]);
  assert.equal(socket.listenerCount("error"), 0);
  assert.equal(socket.listenerCount("close"), 0);
});

test("assistant sessions release listeners on failure, disconnect and invalid clients", async () => {
  const { controller, socket, req, res, destroyed, pending, failVoice } =
    sessions();
  await controller.sendChatMessage(req, res);
  socket.emit("error", Error("disconnected"));
  pending.resolve();
  assert.deepEqual(destroyed, [1]);
  assert.equal(socket.listenerCount("close"), 0);
  failVoice();
  await controller.startVoiceSession(req, res);
  assert.equal(res.statusCode, 500);
  assert.deepEqual(destroyed, [1, 2]);
  assert.equal(socket.listenerCount("close"), 0);
  assert.equal(socket.listenerCount("error"), 0);
  req.body.wsClientId = "missing";
  await controller.sendChatMessage(req, res);
  assert.equal(res.statusCode, 400);
  assert.deepEqual(destroyed, [1, 2]);
});

test("subscription trial validation stops before any subscription can be created", async () => {
  const { SubscriptionPlanController } =
    await import("../src/agents/controllers/subscriptions/SubscriptionPlanController.js");
  let calls = 0;
  const controller = new SubscriptionPlanController({
    async getPlans() {
      return [];
    },
    async createSubscriptions(userId, planIds, method) {
      calls++;
      assert.equal(userId, 17);
      assert.deepEqual(planIds, [5]);
      assert.equal(method, null);
      return { subscriptionId: "sub-test" };
    },
  });
  const res = {
    statusCode: 0,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json() {},
  } as Response;
  const req = { user: { id: 17 }, body: {} } as YpRequest;
  for (const body of [
    { planIds: [5] },
    { isFreeTrialRequest: true },
    { isFreeTrialRequest: true, planIds: [] },
  ]) {
    req.body = body;
    res.statusCode = 0;
    await controller.createSubscriptions(req, res);
    assert.equal(res.statusCode, 400);
    assert.equal(calls, 0);
  }
  req.body = { isFreeTrialRequest: true, planIds: [5] };
  await controller.createSubscriptions(req, res);
  assert.equal(res.statusCode, 201);
  assert.equal(calls, 1);
});
