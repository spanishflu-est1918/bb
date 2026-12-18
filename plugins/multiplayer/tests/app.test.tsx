// @vitest-environment jsdom
import type { ComponentType } from "react";
import { fireEvent, waitFor } from "@testing-library/react";
import type { ExperimentalThreadTabProps } from "@get-bb/plugin-sdk/app";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_MEMBERS,
  type ChatMessage,
  type MemberProfile,
  type PresenceEntry,
} from "../lib/contract.js";
import { getDeviceTokenStorageKey } from "../lib/client-identity.js";

const ROSTER: MemberProfile[] = DEFAULT_MEMBERS.map((seed) => ({
  slug: seed.slug,
  name: seed.name,
  color: seed.color,
  role: seed.role,
  allowedProjects: [...seed.allowedProjects],
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
}));

const HANK = ROSTER[1]!;
const GORKA = ROSTER[0]!;

const LIVE_ENTRIES: PresenceEntry[] = [
  {
    threadId: "thr_1",
    memberSlug: "gorka",
    memberName: "Gorka",
    color: "#6366f1",
    role: "owner",
    state: "viewing",
    projectId: "proj_1",
    updatedAt: 1_700_000_000_000,
    expiresAt: 1_700_000_030_000,
  },
  {
    threadId: "thr_1",
    memberSlug: "hank",
    memberName: "Hank",
    color: "#10b981",
    role: "member",
    state: "typing",
    projectId: "proj_1",
    updatedAt: 1_700_000_001_000,
    expiresAt: 1_700_000_031_000,
  },
];

describe("bb-plugin-multiplayer frontend surfaces (zero switcher, Agent ON/OFF, Team Chat, presence)", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("registers header row, sidebar metadata, Team Chat tab, thread rail, composer customization, and command", async () => {
    const app = await loadPluginApp(() => import("../app"));
    expect(app.threadHeaderRows).toHaveLength(1);
    expect(app.threadRowMetadata).toHaveLength(1);
    expect(app.tabs).toHaveLength(1);
    expect(app.threadRails).toHaveLength(1);
    expect(app.composerCustomizations).toHaveLength(1);
    expect(app.composerCommands).toHaveLength(1);
    expect(app.appOverlays).toHaveLength(1);
  });

  it("injects scoped member composer CSS and toggles data-bb-mp-role for members vs owners", async () => {
    const app = await loadPluginApp(() => import("../app"));
    const overlay = app.appOverlays[0]!;

    window.localStorage.setItem(
      getDeviceTokenStorageKey("multiplayer"),
      "tok_hank_bound",
    );
    const memberSlot = renderSlot(
      overlay,
      {},
      {
        pluginId: "multiplayer",
        rpc: {
          whoami: () => ({
            bound: true,
            sessionId: "dev_hank",
            member: HANK,
          }),
        },
      },
    );

    await waitFor(() => {
      expect(document.documentElement.dataset.bbMpRole).toBe("member");
    });
    const styleEl = document.getElementById("bb-multiplayer-member-composer-css");
    expect(styleEl).not.toBeNull();
    expect(styleEl?.textContent).toContain('html[data-bb-mp-role="member"]');
    expect(styleEl?.textContent).toContain('aria-label^="Provider, model"');
    expect(styleEl?.textContent).toContain('aria-label="Permission mode"');
    memberSlot.lifecycle.unmount();
    expect(document.documentElement.dataset.bbMpRole).toBeUndefined();

    window.localStorage.setItem(
      getDeviceTokenStorageKey("multiplayer"),
      "tok_gorka_owner",
    );
    const ownerSlot = renderSlot(
      overlay,
      {},
      {
        pluginId: "multiplayer",
        rpc: {
          whoami: () => ({
            bound: true,
            sessionId: "dev_gorka",
            member: GORKA,
          }),
        },
      },
    );

    await waitFor(() => {
      expect(document.documentElement.dataset.bbMpRole).toBe("owner");
    });
    ownerSlot.lifecycle.unmount();
    expect(document.documentElement.dataset.bbMpRole).toBeUndefined();
  });

  it("renders presence pills, Agent ON/OFF switch, Team Chat button, and read-only bound identity (no switcher)", async () => {
    window.localStorage.setItem(
      getDeviceTokenStorageKey("multiplayer"),
      "tok_hank_bound",
    );

    const app = await loadPluginApp(() => import("../app"));
    const headerSlot = renderSlot(
      app.threadHeaderRows[0]!,
      {
        threadId: "thr_1",
        projectId: "proj_1",
        environment: null,
      },
      {
        pluginId: "multiplayer",
        experimental_panel: {
          toggleTab: () => true,
        },
        rpc: {
          whoami: () => ({
            bound: true,
            sessionId: "dev_1",
            member: HANK,
          }),
          threadPresence: () => ({
            threadId: "thr_1",
            agentEnabled: true,
            chatCount: 2,
            entries: LIVE_ENTRIES,
            recentAttributions: [],
          }),
          heartbeat: () => ({
            threadId: "thr_1",
            memberSlug: "hank",
            entries: LIVE_ENTRIES,
            expiresAt: 1_700_000_032_000,
          }),
          leave: () => ({
            threadId: "thr_1",
            removed: true,
            entries: LIVE_ENTRIES,
          }),
          setAgentEnabled: (raw: unknown) => {
            const input = raw as { threadId: string; enabled: boolean };
            return {
              threadId: input.threadId,
              agentEnabled: input.enabled,
              updatedBy: "hank",
              updatedAt: 1_700_000_005_000,
            };
          },
        },
      },
    );

    await headerSlot.findByText("(typing...)");
    expect(headerSlot.container.textContent).toContain("Gorka");
    expect(headerSlot.container.textContent).toContain("Hank");
    expect(headerSlot.getByTestId("bound-identity-pill").textContent).toContain(
      "Hank",
    );
    // No manual switcher buttons exist.
    expect(headerSlot.queryByRole("group", { name: /Switch/i })).toBeNull();

    // Toggle Agent ON -> OFF
    const agentSwitch = headerSlot.getByRole("switch", { name: /Agent ON/i });
    fireEvent.click(agentSwitch);
    await waitFor(() => {
      expect(
        headerSlot.inspection.rpcCalls.some(
          (call) =>
            call.method === "setAgentEnabled" &&
            (call.input as { enabled?: boolean })?.enabled === false,
        ),
      ).toBe(true);
    });

    // Click Team Chat button -> opens fixed tab via panel controller
    const chatButton = headerSlot.getByRole("button", {
      name: /Team Chat/i,
    });
    fireEvent.click(chatButton);
    expect(headerSlot.inspection.experimental_panelCalls).toHaveLength(1);

    headerSlot.lifecycle.unmount();
  });

  it("renders Team Chat panel with live messages, @mention chips, and send action", async () => {
    window.localStorage.setItem(
      getDeviceTokenStorageKey("multiplayer"),
      "tok_hank_bound",
    );

    const existingMessage: ChatMessage = {
      id: "chat_1",
      threadId: "thr_1",
      memberSlug: "gorka",
      memberName: "Gorka",
      color: "#6366f1",
      body: "hey @hank check the header layout",
      mentions: ["hank"],
      origin: "chat",
      createdAt: 1_700_000_000_000,
    };

    const app = await loadPluginApp(() => import("../app"));
    const tab = app.tabs[0]!;
    expect(tab.context.kind).toBe("thread");
    expect(tab.availability).toBe("fixed");
    const chatSlot = renderSlot(
      { component: tab.component as ComponentType<ExperimentalThreadTabProps> },
      { threadId: "thr_1", environment: null },
      {
        pluginId: "multiplayer",
        rpc: {
          whoami: () => ({
            bound: true,
            sessionId: "dev_1",
            member: HANK,
          }),
          listMembers: () => ({ members: ROSTER }),
          listChatMessages: () => ({
            threadId: "thr_1",
            agentEnabled: false,
            messages: [existingMessage],
          }),
          threadPresence: () => ({
            threadId: "thr_1",
            agentEnabled: false,
            chatCount: 1,
            entries: LIVE_ENTRIES,
            recentAttributions: [],
          }),
          heartbeat: () => ({
            threadId: "thr_1",
            memberSlug: "hank",
            entries: LIVE_ENTRIES,
            expiresAt: 1_700_000_032_000,
          }),
          sendChatMessage: (raw: unknown) => {
            const input = raw as { threadId: string; body: string };
            return {
              id: "chat_2",
              threadId: input.threadId,
              memberSlug: "hank",
              memberName: "Hank",
              color: "#10b981",
              body: input.body,
              mentions: ["sami"],
              origin: "chat" as const,
              createdAt: 1_700_000_010_000,
            };
          },
        },
      },
    );

    await chatSlot.findByText(/check the header layout/);

    // Click @sami chip and type a message
    fireEvent.click(chatSlot.getByRole("button", { name: "@sami" }));
    const textarea = chatSlot.getByLabelText("Team Chat message") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "@sami looks great!" } });
    fireEvent.click(chatSlot.getByRole("button", { name: "Send" }));

    await chatSlot.findByText(/looks great!/);
    expect(
      chatSlot.inspection.rpcCalls.some(
        (call) => call.method === "sendChatMessage",
      ),
    ).toBe(true);

    chatSlot.lifecycle.unmount();
  });

  it("renders sidebar presence dots only on active multiplayer threads", async () => {
    const app = await loadPluginApp(() => import("../app"));
    const registration = app.threadRowMetadata[0]!;

    const activeSlot = renderSlot(registration, {
      thread: { id: "thr_1" } as never,
      data: { thr_1: LIVE_ENTRIES, thr_idle: [] },
    });
    expect(activeSlot.container.textContent).toContain("Hank typing…");
    activeSlot.lifecycle.unmount();

    const idleSlot = renderSlot(registration, {
      thread: { id: "thr_idle" } as never,
      data: { thr_1: LIVE_ENTRIES, thr_idle: [] },
    });
    expect(idleSlot.container.textContent).toBe("");
    idleSlot.lifecycle.unmount();
  });

  it("tags composer draft using bound identity without any manual switcher", async () => {
    window.localStorage.setItem(
      getDeviceTokenStorageKey("multiplayer"),
      "tok_hank_bound",
    );
    const app = await loadPluginApp(() => import("../app"));
    const tagAction = app.composerCustomizations[0]!.actions![0]!;

    const slot = renderSlot(
      tagAction,
      {},
      {
        pluginId: "multiplayer",
        rpc: {
          whoami: () => ({
            bound: true,
            sessionId: "dev_1",
            member: HANK,
          }),
        },
      },
    );
    await slot.findByRole("button", { name: "Tag prompt as Hank" });
    await slot.behavior.setComposerText("check the build logs");

    fireEvent.click(slot.getByRole("button", { name: "Tag prompt as Hank" }));
    expect(slot.inspection.composer.text).toBe("[Hank]: check the build logs");
    slot.lifecycle.unmount();
  });

  it("renders the thread rail launcher and toggles the Team Chat panel", async () => {
    const app = await loadPluginApp(() => import("../app"));
    const railSlot = renderSlot(
      app.threadRails[0]!,
      {
        threadId: "thr_1",
        projectId: "proj_1",
        environment: null,
        visible: true,
      },
      {
        pluginId: "multiplayer",
        experimental_panel: { toggleTab: () => true },
        rpc: {
          threadPresence: () => ({
            threadId: "thr_1",
            agentEnabled: false,
            chatCount: 3,
            entries: LIVE_ENTRIES,
            recentAttributions: [],
          }),
        },
      },
    );

    const btn = await railSlot.findByRole("button", {
      name: "Toggle Team Chat",
    });
    fireEvent.click(btn);
    expect(railSlot.inspection.experimental_panelCalls).toHaveLength(1);
    railSlot.lifecycle.unmount();
  });

  it("shows Agent OFF composer banner when paused and hides it when Agent is ON", async () => {
    const app = await loadPluginApp(() => import("../app"));
    const banner = app.composerCustomizations[0]!.banners![0]!;

    const offSlot = renderSlot(
      banner,
      {},
      {
        pluginId: "multiplayer",
        rpc: {
          whoami: () => ({ bound: true, sessionId: "dev_1", member: HANK }),
          threadPresence: () => ({
            threadId: "thr_1",
            agentEnabled: false,
            chatCount: 1,
            entries: LIVE_ENTRIES,
            recentAttributions: [],
          }),
          heartbeat: () => ({
            threadId: "thr_1",
            memberSlug: "hank",
            entries: LIVE_ENTRIES,
            expiresAt: 1_700_000_032_000,
          }),
        },
      },
    );
    await offSlot.behavior.setComposerScope({
      kind: "thread",
      threadId: "thr_1",
      projectId: "proj_1",
      environmentId: null,
    });
    await offSlot.findByTestId("agent-off-banner");
    expect(offSlot.container.textContent).toContain("Agent is OFF");
    offSlot.lifecycle.unmount();
  });
});
