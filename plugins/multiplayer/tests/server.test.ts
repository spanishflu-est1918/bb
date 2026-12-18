import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createFakePluginHost,
  experimental_scanPublicSdkOnly,
  makeMessageDispatchHookContext,
  makeQueueEntry,
  makeThreadResponse,
} from "@get-bb/plugin-sdk/testing";
import { describe, expect, it } from "vitest";
import {
  createMultiplayerPlugin,
  type ChatMessage,
  type MemberProfile,
  type MultiplayerStatus,
  type PresenceEntry,
  type WhoamiResult,
} from "../server.js";

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("bb-plugin-multiplayer backend: invites, bound sessions, Agent ON/OFF, team chat, presence, CLI", () => {
  it("uses only public @get-bb/plugin-sdk imports", async () => {
    const scan = await experimental_scanPublicSdkOnly(PACKAGE_ROOT, {
      allow: [
        /^react(\/|$)/,
        /^react-dom(\/|$)/,
        /^@testing-library\/react$/,
        /^vitest(\/|$)/,
      ],
    });
    expect(scan.violations).toEqual([]);
    expect(scan.privateDependencies).toEqual([]);
  });

  it("issues one-time personal invite links via CLI, permanently binds device via /join + /session, and supports revoke", async () => {
    let clock = 1_700_000_000_000;
    const factory = createMultiplayerPlugin({ now: () => clock });
    const { bb, harness } = createFakePluginHost({
      pluginId: "multiplayer",
      appUrl: "https://team.getbb.app",
    });
    await factory(bb);

    // 1. Generate personal invite for Hank
    const inviteRes = await harness.behavior.runCli([
      "invite",
      "hank",
      "--ttl-hours",
      "24",
      "--json",
    ]);
    expect(inviteRes.exitCode).toBe(0);
    const inviteData = JSON.parse(inviteRes.stdout) as {
      inviteId: string;
      member: MemberProfile;
      joinUrl: string;
      expiresAt: number;
    };
    expect(inviteData.member.slug).toBe("hank");
    expect(inviteData.joinUrl).toContain(
      "https://team.getbb.app/api/v1/plugins/multiplayer/http/join?token=",
    );

    const parsedUrl = new URL(inviteData.joinUrl);
    const token = parsedUrl.searchParams.get("token")!;
    expect(token.length).toBeGreaterThan(20);

    // 2. Redeem once via GET /join
    const joinRes = await harness.behavior.fetchHttp(
      "GET",
      `/join?token=${encodeURIComponent(token)}`,
      {
        headers: {
          "user-agent":
            "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1",
        },
      },
    );
    expect(joinRes.status).toBe(200);
    const setCookie = joinRes.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("bb_mp_device=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    const html = await joinRes.text();
    expect(html).toContain("Welcome, Hank");

    const cookieMatch = /bb_mp_device=([^;]+)/.exec(setCookie);
    expect(cookieMatch).not.toBeNull();
    const deviceToken = decodeURIComponent(cookieMatch![1]!);

    // 3. Reusing the same invite link fails with 410 Gone
    const reuseRes = await harness.behavior.fetchHttp(
      "GET",
      `/join?token=${encodeURIComponent(token)}`,
    );
    expect(reuseRes.status).toBe(410);

    // 4. GET /session with cookie resolves Hank's bound identity
    const sessionRes = await harness.behavior.fetchHttp("GET", "/session", {
      headers: { cookie: `bb_mp_device=${encodeURIComponent(deviceToken)}` },
    });
    expect(sessionRes.status).toBe(200);
    const sessionJson = (await sessionRes.json()) as {
      bound: boolean;
      sessionId: string;
      member: MemberProfile;
      deviceToken: string;
    };
    expect(sessionJson.bound).toBe(true);
    expect(sessionJson.member.slug).toBe("hank");
    expect(sessionJson.deviceToken).toBe(deviceToken);

    // 5. whoami RPC + authoritative heartbeat (ignores spoofed memberSlug)
    const whoami = (await harness.behavior.callRpc("whoami", {
      deviceToken,
    })) as WhoamiResult;
    expect(whoami.bound).toBe(true);
    expect(whoami.member.slug).toBe("hank");

    const beat = (await harness.behavior.callRpc("heartbeat", {
      threadId: "thr_auth",
      deviceToken,
      memberSlug: "gorka", // spoof attempt — must be ignored in favor of bound token
      state: "viewing",
    })) as { memberSlug: string; entries: PresenceEntry[] };
    expect(beat.memberSlug).toBe("hank");
    expect(beat.entries[0]?.memberSlug).toBe("hank");

    // 6. Bound session survives reload, lists in CLI, and can be revoked
    const reloaded = await harness.lifecycle.reload(factory);
    const sessionsCli = await reloaded.harness.behavior.runCli([
      "sessions",
      "--json",
    ]);
    expect(sessionsCli.exitCode).toBe(0);
    const sessionsList = JSON.parse(sessionsCli.stdout) as {
      sessions: Array<{ id: string; memberSlug: string; label: string }>;
    };
    expect(sessionsList.sessions).toHaveLength(1);
    expect(sessionsList.sessions[0]?.memberSlug).toBe("hank");
    expect(sessionsList.sessions[0]?.label).toContain("iPhone");

    const revokeCli = await reloaded.harness.behavior.runCli([
      "revoke-session",
      sessionJson.sessionId,
    ]);
    expect(revokeCli.exitCode).toBe(0);

    const afterRevoke = (await reloaded.harness.behavior.callRpc("whoami", {
      deviceToken,
    })) as WhoamiResult;
    expect(afterRevoke.bound).toBe(false);

    await reloaded.harness.lifecycle.dispose();
  });

  it("toggles Agent ON/OFF per thread: routes human messages to Team Chat when OFF and wakes on @agent", async () => {
    let clock = 1_700_000_000_000;
    const factory = createMultiplayerPlugin({ now: () => clock });
    const { bb, harness } = createFakePluginHost({ pluginId: "multiplayer" });
    await factory(bb);

    const dispatchHook =
      harness.inspection.registrations.hooks["message.dispatch"]!;
    const instructionsProvider =
      harness.inspection.registrations.instructionProvider!;

    // Default state: Agent ON
    const initialPresence = (await harness.behavior.callRpc("threadPresence", {
      threadId: "thr_chat",
    })) as { agentEnabled: boolean; chatCount: number };
    expect(initialPresence.agentEnabled).toBe(true);
    expect(initialPresence.chatCount).toBe(0);

    // Switch Agent OFF for thr_chat
    const toggled = (await harness.behavior.callRpc("setAgentEnabled", {
      threadId: "thr_chat",
      enabled: false,
      memberSlug: "gorka",
    })) as { agentEnabled: boolean; updatedBy: string };
    expect(toggled.agentEnabled).toBe(false);
    expect(toggled.updatedBy).toBe("gorka");

    // Human message without @agent is routed to Team Chat and does NOT wake the AI
    const humanOnlyDecision = await dispatchHook(
      makeMessageDispatchHookContext({
        thread: { id: "thr_chat" },
        project: { id: "proj_hive", name: "Hive" },
        initiator: "user",
        input: { text: "[Hank]: wait before we merge, @sami check the CSS", blocks: [] },
      }),
    );
    expect(humanOnlyDecision.action).toBe("reject");
    if (humanOnlyDecision.action === "reject") {
      expect(humanOnlyDecision.message).toContain("Team Chat");
    }

    // Verify message landed in persistent Team Chat with mentions extracted
    const chatList = (await harness.behavior.callRpc("listChatMessages", {
      threadId: "thr_chat",
    })) as { agentEnabled: boolean; messages: ChatMessage[] };
    expect(chatList.agentEnabled).toBe(false);
    expect(chatList.messages).toHaveLength(1);
    expect(chatList.messages[0]?.memberSlug).toBe("hank");
    expect(chatList.messages[0]?.origin).toBe("composer-agent-off");
    expect(chatList.messages[0]?.mentions).toEqual(["sami"]);

    // Direct Team Chat message from Sami works live
    clock += 1_000;
    const samiReply = (await harness.behavior.callRpc("sendChatMessage", {
      threadId: "thr_chat",
      memberSlug: "sami",
      body: "looks clean @hank! ready for @agent",
    })) as ChatMessage;
    expect(samiReply.memberSlug).toBe("sami");
    expect(samiReply.mentions).toEqual(["hank", "agent"]);

    // Explicit @agent prompt wakes the AI even while Agent switch is OFF
    clock += 1_000;
    const wakeDecision = await dispatchHook(
      makeMessageDispatchHookContext({
        thread: { id: "thr_chat" },
        project: { id: "proj_hive", name: "Hive" },
        initiator: "user",
        input: { text: "[Hank]: @agent please run the test suite now", blocks: [] },
      }),
    );
    expect(wakeDecision).toEqual({ action: "proceed" });

    // Agent instructions include speaker attribution AND recent Team Chat notes
    const instructions = instructionsProvider({
      threadId: "thr_chat",
      projectId: "proj_hive",
    });
    expect(instructions).toContain('"Hank"');
    expect(instructions).toContain("Agent switch is OFF");
    expect(instructions).toContain("looks clean @hank!");

    // Queued re-attempt deduplicates cleanly when Agent is turned back ON
    await harness.behavior.callRpc("setAgentEnabled", {
      threadId: "thr_chat",
      enabled: true,
      memberSlug: "gorka",
    });
    const queuedCtx = makeMessageDispatchHookContext({
      thread: { id: "thr_chat" },
      project: { id: "proj_hive", name: "Hive" },
      initiator: "user",
      input: { text: "[Gorka]: ship it", blocks: [] },
      queuedMessages: [makeQueueEntry({ id: "q_1" })],
    });
    expect(await dispatchHook(queuedCtx)).toEqual({ action: "proceed" });
    expect(await dispatchHook(queuedCtx)).toEqual({ action: "proceed" });

    const attrs = (await harness.behavior.callRpc("threadAttributions", {
      threadId: "thr_chat",
    })) as { attributions: Array<{ memberSlug: string }> };
    expect(attrs.attributions).toHaveLength(2);

    await harness.lifecycle.dispose();
  });

  it("tracks per-thread presence heartbeats, 30s TTL expiry, and CLI status/members/add-member", async () => {
    let clock = 1_700_000_000_000;
    const factory = createMultiplayerPlugin({
      presenceTtlMs: 30_000,
      reaperIntervalMs: 10,
      now: () => clock,
    });
    const { bb, harness } = createFakePluginHost({ pluginId: "multiplayer" });
    await factory(bb);

    await harness.behavior.runCli([
      "add-member",
      "nina",
      "Nina",
      "--role",
      "member",
      "--color",
      "#0ea5e9",
      "--projects",
      "proj_a",
    ]);

    await harness.behavior.callRpc("heartbeat", {
      threadId: "thr_room",
      memberSlug: "gorka",
      state: "viewing",
      projectId: "proj_a",
    });
    clock += 5_000;
    await harness.behavior.callRpc("heartbeat", {
      threadId: "thr_room",
      memberSlug: "hank",
      state: "typing",
      projectId: "proj_a",
    });

    const keyed = (await harness.behavior.callRpc("threadsPresence", {
      keys: ["thr_room", "thr_empty"],
    })) as Record<string, PresenceEntry[]>;
    expect(keyed.thr_room).toHaveLength(2);
    expect(keyed.thr_empty).toEqual([]);

    const statusJson = await harness.behavior.runCli(["status", "--json"]);
    expect(statusJson.exitCode).toBe(0);
    const status = JSON.parse(statusJson.stdout) as MultiplayerStatus;
    expect(status.memberCount).toBe(4);
    expect(status.onlineMemberCount).toBe(2);
    expect(status.activeThreadCount).toBe(1);

    // Expire both via clock + presence-reaper
    clock += 35_000;
    const svc = harness.behavior.runService("presence-reaper");
    await new Promise((r) => setTimeout(r, 30));
    svc.controller.abort();
    await svc.done;

    const afterReap = (await harness.behavior.callRpc("threadPresence", {
      threadId: "thr_room",
    })) as { entries: PresenceEntry[] };
    expect(afterReap.entries).toEqual([]);

    // Thread deletion clears presence immediately
    await harness.behavior.callRpc("heartbeat", {
      threadId: "thr_del",
      memberSlug: "sami",
      state: "viewing",
    });
    await harness.behavior.emitThreadEvent("thread.deleted", {
      thread: makeThreadResponse({ id: "thr_del" }),
    });
    const afterDelete = (await harness.behavior.callRpc("threadPresence", {
      threadId: "thr_del",
    })) as { entries: PresenceEntry[] };
    expect(afterDelete.entries).toEqual([]);

    await harness.lifecycle.dispose();
  });
});
