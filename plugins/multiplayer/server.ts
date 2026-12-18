import {
  PluginCliError,
  cliCommand,
  defineCli,
  defineRpcContract,
  experimental_PluginRpcRefusal,
  type BbPluginApi,
} from "@get-bb/plugin-sdk";
import {
  buildMultiplayerAgentInstructions,
  extractSubmissionMetadata,
  isMemberAllowedInProject,
  resolvePromptSpeaker,
  truncatePromptPreview,
} from "./lib/attribution.js";
import {
  DEFAULT_INVITE_TTL_HOURS,
  DEFAULT_PRESENCE_TTL_MS,
  DEVICE_COOKIE_NAME,
  formatPresenceSummary,
  hasExplicitAgentWake,
  isValidHexColor,
  normalizeMemberSlug,
  rpcContract,
  type MemberProfile,
  type MemberRole,
  type MultiplayerStatus,
} from "./lib/contract.js";
import { PresenceTracker } from "./lib/presence.js";
import { MultiplayerStore } from "./lib/storage.js";

export const pluginRpcContract = defineRpcContract(rpcContract);
export { rpcContract };
export type {
  ActiveThreadPresence,
  ChatMessage,
  ChatMessageOrigin,
  DeviceSessionInfo,
  MemberProfile,
  MemberRole,
  MultiplayerStatus,
  PresenceEntry,
  PresenceState,
  PromptAttribution,
  WhoamiResult,
} from "./lib/contract.js";

export interface CreateMultiplayerPluginOptions {
  presenceTtlMs?: number;
  reaperIntervalMs?: number;
  now?: () => number;
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function parseCookieHeader(
  cookieHeader: string | undefined | null,
  name: string,
): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    if (key !== name) continue;
    const rawVal = part.slice(eqIndex + 1).trim();
    try {
      return decodeURIComponent(rawVal);
    } catch {
      return rawVal;
    }
  }
  return null;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function describeUserAgent(ua: string | undefined | null): string {
  if (!ua) return "Browser";
  const lower = ua.toLowerCase();
  const device = lower.includes("iphone")
    ? "iPhone"
    : lower.includes("ipad")
      ? "iPad"
      : lower.includes("android")
        ? "Android"
        : lower.includes("macintosh") || lower.includes("mac os")
          ? "Mac"
          : lower.includes("windows")
            ? "Windows"
            : "Browser";
  const browser = lower.includes("edg/")
    ? "Edge"
    : lower.includes("chrome/") || lower.includes("crios/")
      ? "Chrome"
      : lower.includes("firefox/")
        ? "Firefox"
        : lower.includes("safari/")
          ? "Safari"
          : "";
  return browser ? `${device} · ${browser}` : device;
}

function renderJoinErrorHtml(title: string, detail: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(title)} — BB Multiplayer</title>
  <style>
    :root { color-scheme: light dark; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: Canvas; color: CanvasText; padding: 24px; }
    .card { max-width: 420px; width: 100%; border: 1px solid color-mix(in srgb, CanvasText 14%, transparent); border-radius: 14px; padding: 24px; background: color-mix(in srgb, CanvasText 3%, Canvas); }
    h1 { margin: 0 0 8px; font-size: 18px; }
    p { margin: 0 0 16px; font-size: 14px; opacity: 0.78; line-height: 1.5; }
    a { display: inline-block; padding: 8px 14px; border-radius: 8px; background: CanvasText; color: Canvas; text-decoration: none; font-size: 13px; font-weight: 600; }
  </style>
</head>
<body>
  <main class="card">
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(detail)}</p>
    <a href="/">Return to BB</a>
  </main>
</body>
</html>`;
}

function renderJoinSuccessHtml(params: {
  pluginId: string;
  member: MemberProfile;
  deviceToken: string;
}): string {
  const storageKey = `bb-plugin:${params.pluginId}:device-token`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Joined as ${escapeHtml(params.member.name)} — BB Multiplayer</title>
  <style>
    :root { color-scheme: light dark; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: Canvas; color: CanvasText; padding: 24px; }
    .card { max-width: 420px; width: 100%; border: 1px solid color-mix(in srgb, CanvasText 14%, transparent); border-radius: 14px; padding: 24px; background: color-mix(in srgb, CanvasText 3%, Canvas); text-align: center; }
    .avatar { width: 48px; height: 48px; border-radius: 999px; display: inline-grid; place-items: center; color: #fff; font-weight: 700; font-size: 18px; margin-bottom: 12px; }
    h1 { margin: 0 0 8px; font-size: 18px; }
    p { margin: 0 0 18px; font-size: 14px; opacity: 0.78; line-height: 1.5; }
    a { display: inline-block; padding: 9px 16px; border-radius: 8px; background: CanvasText; color: Canvas; text-decoration: none; font-size: 13px; font-weight: 600; }
  </style>
</head>
<body>
  <main class="card">
    <div class="avatar" style="background:${escapeHtml(params.member.color)}">${escapeHtml(params.member.name.slice(0, 1).toUpperCase())}</div>
    <h1>Welcome, ${escapeHtml(params.member.name)}</h1>
    <p>This browser is now permanently bound to <strong>@${escapeHtml(params.member.slug)}</strong> (${escapeHtml(params.member.role)}). Opening BB…</p>
    <a href="/">Open BB</a>
  </main>
  <script>
    try {
      window.localStorage.setItem(${JSON.stringify(storageKey)}, ${JSON.stringify(params.deviceToken)});
    } catch (e) {}
    setTimeout(function () { window.location.replace("/"); }, 500);
  </script>
</body>
</html>`;
}

function formatMembersTable(members: readonly MemberProfile[]): string {
  const lines = ["Team Members:"];
  for (const member of members) {
    const projects = member.allowedProjects.join(", ");
    lines.push(
      `  ${member.slug.padEnd(12)} ${member.name.padEnd(16)} role=${member.role.padEnd(6)} color=${member.color} projects=[${projects}]`,
    );
  }
  return lines.join("\n");
}

function formatStatusReport(status: MultiplayerStatus): string {
  const lines = [
    "BB Multiplayer Status",
    `  members:         ${status.memberCount} registered, ${status.onlineMemberCount} online`,
    `  bound devices:   ${status.activeDeviceSessionCount} active (${status.pendingInviteCount} pending invites)`,
    `  presence TTL:    ${Math.round(status.presenceTtlMs / 1000)}s`,
    `  active threads:  ${status.activeThreadCount}`,
    `  team chat msgs:  ${status.chatMessageCount}`,
    `  attributions:    ${status.attributionCount} recorded`,
  ];

  if (status.onlineMembers.length > 0) {
    lines.push(
      `  online now:      ${status.onlineMembers.map((member) => `${member.name} (@${member.slug})`).join(", ")}`,
    );
  }

  if (status.activeThreads.length > 0) {
    lines.push("");
    lines.push("Active Threads:");
    for (const active of status.activeThreads) {
      const agentTag = active.agentEnabled ? "Agent:ON" : "Agent:OFF";
      lines.push(
        `  ${active.threadId}  [${agentTag}]  ${formatPresenceSummary(active.entries)}`,
      );
    }
  }

  if (status.recentAttributions.length > 0) {
    lines.push("");
    lines.push("Recent Attributed Prompts:");
    for (const item of status.recentAttributions.slice(0, 5)) {
      const tagBadge = item.tagged ? "tagged" : item.source;
      lines.push(
        `  [${item.memberName}] (${tagBadge}) on ${item.threadId}: ${item.promptPreview}`,
      );
    }
  }

  return lines.join("\n");
}

export function createMultiplayerPlugin(
  options: CreateMultiplayerPluginOptions = {},
) {
  return async function plugin(bb: BbPluginApi) {
    const now = options.now ?? (() => Date.now());
    const presenceTtlMs = options.presenceTtlMs ?? DEFAULT_PRESENCE_TTL_MS;
    const reaperIntervalMs = options.reaperIntervalMs ?? 5_000;

    const store = new MultiplayerStore(bb.storage, now);
    const presence = new PresenceTracker({ ttlMs: presenceTtlMs, now });

    const resolveDefaultHostMember = () => {
      const envSlug = process.env.BB_MULTIPLAYER_DEFAULT_MEMBER?.trim();
      if (envSlug) {
        const matched = store.getMember(envSlug);
        if (matched) return matched;
      }
      return store.getDefaultOwner();
    };

    const resolveCallerMember = (input: {
      deviceToken?: string | null;
      memberSlug?: string;
    }): { member: MemberProfile; bound: boolean; sessionId: string | null } => {
      if (input.deviceToken) {
        const resolved = store.resolveDeviceSession(input.deviceToken, now());
        if (resolved) {
          return {
            member: resolved.member,
            bound: true,
            sessionId: resolved.session.id,
          };
        }
      }

      if (input.memberSlug) {
        const member = store.getMember(input.memberSlug);
        if (!member) {
          throw new experimental_PluginRpcRefusal({
            code: "not_found",
            message: `Unknown multiplayer member "${input.memberSlug}".`,
          });
        }
        return { member, bound: false, sessionId: null };
      }

      return {
        member: resolveDefaultHostMember(),
        bound: false,
        sessionId: null,
      };
    };

    const resolveInviteBaseUrl = (override?: string): string => {
      const explicit = override?.trim();
      if (explicit) return explicit.replace(/\/+$/, "");

      const appUrl = bb.server.experimental_appUrl?.trim();
      if (appUrl) return appUrl.replace(/\/+$/, "");

      try {
        return bb.server.loopbackBaseUrl.replace(/\/+$/, "");
      } catch {
        return "http://127.0.0.1:38886";
      }
    };

    const buildStatus = (): MultiplayerStatus => {
      const members = store.listMembers();
      const onlineSlugs = new Set(presence.listOnlineMemberSlugs());
      const onlineMembers = members.filter((member) =>
        onlineSlugs.has(member.slug),
      );
      const activeThreads = presence.listActiveThreads((threadId) =>
        store.isAgentEnabled(threadId),
      );
      const recentAttributions = store.listRecentAttributions(10);

      return {
        presenceTtlMs,
        memberCount: members.length,
        onlineMemberCount: onlineMembers.length,
        onlineMembers,
        activeThreadCount: activeThreads.length,
        activeThreads,
        activeDeviceSessionCount: store.countActiveDeviceSessions(),
        pendingInviteCount: store.countPendingInvites(now()),
        chatMessageCount: store.countChatMessages(),
        attributionCount: store.countAttributions(),
        recentAttributions,
      };
    };

    const publishPresenceUpdate = (threadId: string) => {
      const entries = presence.getThreadPresence(threadId);
      bb.realtime.publish("presence", {
        type: "presence.updated",
        threadId,
        entries,
        timestamp: now(),
      });
      bb.rpc.experimental_invalidate(["presence", `presence:${threadId}`]);
    };

    const addOrUpdateMember = (input: {
      slug: string;
      name: string;
      color?: string;
      role?: MemberRole;
      allowedProjects?: readonly string[];
    }): MemberProfile => {
      const normalizedSlug = normalizeMemberSlug(input.slug);
      if (!normalizedSlug) {
        throw new experimental_PluginRpcRefusal({
          code: "invalid",
          message: "Member slug must contain at least one letter or digit.",
        });
      }
      if (!input.name.trim()) {
        throw new experimental_PluginRpcRefusal({
          code: "invalid",
          message: "Member name must not be empty.",
        });
      }
      if (input.color !== undefined && !isValidHexColor(input.color)) {
        throw new experimental_PluginRpcRefusal({
          code: "invalid",
          message: `Invalid hex color "${input.color}". Expected #RRGGBB (e.g. #10b981).`,
        });
      }

      const saved = store.upsertMember({
        slug: normalizedSlug,
        name: input.name,
        color: input.color,
        role: input.role,
        allowedProjects: input.allowedProjects,
        now: now(),
      });

      const affectedThreads = presence.syncMemberProfile(saved);
      bb.realtime.publish("members", {
        type: "members.updated",
        member: saved,
        timestamp: now(),
      });
      bb.rpc.experimental_invalidate(["members"]);
      for (const threadId of affectedThreads) {
        publishPresenceUpdate(threadId);
      }

      return saved;
    };

    // --- HTTP Routes: One-Time Invite Redemption & Cookie Session Bootstrap ---

    bb.http.route(
      "GET",
      "/join",
      (c) => {
        const token = c.req.query("token") ?? "";
        const ua = c.req.header("user-agent") ?? "";
        const isLinkPreviewBot =
          /facebookexternalhit|WhatsApp|Slackbot|TelegramBot|Twitterbot|Discordbot|LinkedInBot|Applebot|LinkPresentation|CFNetwork|Preview|bot\b|crawler|spider/i.test(
            ua,
          );
        if (isLinkPreviewBot) {
          return new Response(
            "<!doctype html><html><head><meta charset='utf-8'><title>BB Multiplayer Invite</title><meta property='og:title' content='Join BB Multiplayer'></head><body>Open this link in your browser to join.</body></html>",
            {
              status: 200,
              headers: {
                "content-type": "text/html; charset=utf-8",
                "cache-control": "no-store",
              },
            },
          );
        }
        const deviceLabel = describeUserAgent(ua);
        const redeemed = store.redeemInvite({
          token,
          deviceLabel,
          now: now(),
        });

        if (!redeemed.ok) {
          const status = redeemed.reason === "invalid" ? 400 : 410;
          const message =
            redeemed.reason === "used"
              ? "This personal invite link has already been redeemed. Ask the host for a fresh invite link."
              : redeemed.reason === "expired"
                ? "This personal invite link has expired. Ask the host to generate a new invite link."
                : "This invite link is missing or invalid.";
          return new Response(
            renderJoinErrorHtml("Invite Link Unavailable", message),
            {
              status,
              headers: {
                "content-type": "text/html; charset=utf-8",
                "cache-control": "no-store",
              },
            },
          );
        }

        const isHttps = c.req.url.startsWith("https://");
        const cookieParts = [
          `${DEVICE_COOKIE_NAME}=${encodeURIComponent(redeemed.value.deviceToken)}`,
          "Path=/",
          "HttpOnly",
          "SameSite=Lax",
          "Max-Age=31536000",
          ...(isHttps ? ["Secure"] : []),
        ];

        bb.log.info(
          `Bound device ${redeemed.value.sessionId} (${deviceLabel}) to @${redeemed.value.member.slug}`,
        );

        return new Response(
          renderJoinSuccessHtml({
            pluginId: bb.pluginId,
            member: redeemed.value.member,
            deviceToken: redeemed.value.deviceToken,
          }),
          {
            status: 200,
            headers: {
              "content-type": "text/html; charset=utf-8",
              "cache-control": "no-store",
              "set-cookie": cookieParts.join("; "),
            },
          },
        );
      },
      { auth: "none" },
    );

    bb.http.route(
      "GET",
      "/session",
      (c) => {
        const cookieToken = parseCookieHeader(
          c.req.header("cookie"),
          DEVICE_COOKIE_NAME,
        );
        const resolved = store.resolveDeviceSession(cookieToken, now());
        if (!resolved || !cookieToken) {
          return new Response(
            JSON.stringify({
              bound: false,
              sessionId: null,
              member: null,
              deviceToken: null,
            }),
            {
              status: 200,
              headers: {
                "content-type": "application/json; charset=utf-8",
                "cache-control": "no-store",
              },
            },
          );
        }

        return new Response(
          JSON.stringify({
            bound: true,
            sessionId: resolved.session.id,
            member: resolved.member,
            deviceToken: cookieToken,
          }),
          {
            status: 200,
            headers: {
              "content-type": "application/json; charset=utf-8",
              "cache-control": "no-store",
            },
          },
        );
      },
      { auth: "none" },
    );

    // --- Typed RPC Surface ---

    bb.rpc.register(pluginRpcContract, {
      whoami: ({ deviceToken }) => {
        if (deviceToken) {
          const resolved = store.resolveDeviceSession(deviceToken, now());
          if (resolved) {
            return {
              bound: true,
              sessionId: resolved.session.id,
              member: resolved.member,
            };
          }
        }
        return {
          bound: false,
          sessionId: null,
          member: resolveDefaultHostMember(),
        };
      },
      listMembers: () => ({
        members: store.listMembers(),
      }),
      createInvite: ({ memberSlug, deviceToken, baseUrl }) => {
        const caller = resolveCallerMember({ deviceToken });
        if (caller.member.role !== "owner") {
          throw new experimental_PluginRpcRefusal({
            code: "forbidden",
            message: "Only workspace owners can create invite links.",
          });
        }
        const target = store.getMember(memberSlug);
        if (!target) {
          throw new experimental_PluginRpcRefusal({
            code: "not_found",
            message: `Unknown multiplayer member "${memberSlug}".`,
          });
        }
        const issued = store.createInvite({
          memberSlug: target.slug,
          now: now(),
        });
        const origin = resolveInviteBaseUrl(baseUrl);
        return {
          memberSlug: target.slug,
          inviteUrl: `${origin}/api/v1/plugins/${bb.pluginId}/http/join?token=${encodeURIComponent(issued.token)}`,
          expiresAt: issued.expiresAt,
        };
      },
      addMember: (input) => addOrUpdateMember(input),
      heartbeat: ({ threadId, deviceToken, memberSlug, state, projectId }) => {
        const { member } = resolveCallerMember({ deviceToken, memberSlug });
        const result = presence.heartbeat({
          threadId,
          member,
          state,
          projectId,
        });

        if (result.changed) {
          publishPresenceUpdate(threadId);
        }

        return {
          threadId,
          memberSlug: member.slug,
          entries: result.entries,
          expiresAt: result.expiresAt,
        };
      },
      leave: ({ threadId, deviceToken, memberSlug }) => {
        const { member } = resolveCallerMember({ deviceToken, memberSlug });
        const result = presence.leave({
          threadId,
          memberSlug: member.slug,
        });

        if (result.removed) {
          publishPresenceUpdate(threadId);
        }

        return {
          threadId,
          removed: result.removed,
          entries: result.entries,
        };
      },
      threadPresence: ({ threadId }) => ({
        threadId,
        agentEnabled: store.isAgentEnabled(threadId),
        chatCount: store.countChatMessages(threadId),
        entries: presence.getThreadPresence(threadId),
        recentAttributions: store.listAttributionsByThread(threadId, 10),
      }),
      threadsPresence: ({ keys }) => presence.getManyThreadsPresence(keys),
      setAgentEnabled: ({ threadId, enabled, deviceToken, memberSlug }) => {
        const { member } = resolveCallerMember({ deviceToken, memberSlug });
        const wasEnabled = store.isAgentEnabled(threadId);
        const updated = store.setAgentEnabled({
          threadId,
          enabled,
          updatedBy: member.slug,
          now: now(),
        });

        bb.realtime.publish("thread-settings", {
          type: "thread-settings.updated",
          ...updated,
        });
        bb.rpc.experimental_invalidate([
          `thread-settings:${threadId}`,
          `presence:${threadId}`,
        ]);

        if (!wasEnabled && enabled) {
          const unreadOffline = store
            .listChatMessages(threadId, 50)
            .filter((msg) => msg.origin === "composer-agent-off");
          if (unreadOffline.length > 0) {
            const baseUrl = bb.server.loopbackBaseUrl.replace(/\/+$/, "");
            void fetch(`${baseUrl}/api/v1/threads/${encodeURIComponent(threadId)}/send`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                mode: "auto",
                input: [
                  {
                    type: "text",
                    text: "__bb_multiplayer_wake__",
                  },
                ],
              }),
            }).catch((error: unknown) => {
              bb.log.warn(
                `Failed to auto-wake thread ${threadId}: ${error instanceof Error ? error.message : String(error)}`,
              );
            });
          }
        }

        return updated;
      },
      listChatMessages: ({ threadId, limit }) => ({
        threadId,
        agentEnabled: store.isAgentEnabled(threadId),
        messages: store.listChatMessages(threadId, limit ?? 100),
      }),
      sendChatMessage: ({ threadId, body, deviceToken, memberSlug }) => {
        const trimmed = body.trim();
        if (!trimmed) {
          throw new experimental_PluginRpcRefusal({
            code: "invalid",
            message: "Chat message must not be empty.",
          });
        }
        const { member } = resolveCallerMember({ deviceToken, memberSlug });
        const message = store.addChatMessage({
          threadId,
          member,
          body: trimmed,
          origin: "chat",
          now: now(),
        });

        bb.realtime.publish("chat", {
          type: "chat.message",
          threadId,
          message,
        });
        bb.rpc.experimental_invalidate([
          `chat:${threadId}`,
          `presence:${threadId}`,
        ]);

        return message;
      },
      threadAttributions: ({ threadId, limit }) => ({
        threadId,
        attributions: store.listAttributionsByThread(threadId, limit ?? 20),
      }),
      status: () => buildStatus(),
    });

    // --- Dispatch Hook: Attribution, Project Access, & Agent ON/OFF Gate ---

    bb.experimental_hooks.on("message.dispatch", (ctx) => {
      if (ctx.input.text.trim() === "__bb_multiplayer_wake__") {
        return {
          action: "proceed",
          hideUserBubble: true,
        } as unknown as { action: "proceed" };
      }
      if (ctx.initiator !== "user") {
        return { action: "proceed" };
      }

      const members = store.listMembers();
      const defaultOwner = resolveDefaultHostMember();
      const threadEntries = presence.getThreadPresence(ctx.thread.id);

      const submissionMeta = extractSubmissionMetadata(
        ctx.experimental_submission,
        bb.pluginId,
      );
      const boundSession = submissionMeta.deviceToken
        ? store.resolveDeviceSession(submissionMeta.deviceToken, now())
        : null;

      const resolved = resolvePromptSpeaker({
        text: ctx.input.text,
        members,
        defaultOwner,
        presenceEntries: threadEntries,
        boundSessionMember: boundSession?.member ?? null,
        submission: ctx.experimental_submission,
        pluginId: bb.pluginId,
      });

      if (
        !isMemberAllowedInProject(
          resolved.member,
          ctx.project.id,
          ctx.project.name,
        )
      ) {
        return {
          action: "reject",
          message: `${resolved.member.name} (@${resolved.member.slug}) does not have access to project "${ctx.project.name}".`,
        };
      }

      const agentEnabled = store.isAgentEnabled(ctx.thread.id);
      const wakesAgent = hasExplicitAgentWake(ctx.input.text);

      // When Agent is OFF and prompt does not explicitly mention @agent,
      // route the human message into live Team Chat without waking the AI agent.
      if (!agentEnabled && !wakesAgent) {
        const chatBody = (resolved.cleanBody || ctx.input.text).trim();
        if (chatBody.length > 0) {
          const message = store.addChatMessage({
            threadId: ctx.thread.id,
            member: resolved.member,
            body: chatBody,
            origin: "composer-agent-off",
            now: now(),
          });
          bb.realtime.publish("chat", {
            type: "chat.message",
            threadId: ctx.thread.id,
            message,
          });
          bb.rpc.experimental_invalidate([
            `chat:${ctx.thread.id}`,
            `presence:${ctx.thread.id}`,
          ]);
        }

        return {
          action: "record_only",
          text: chatBody,
          author: {
            slug: resolved.member.slug,
            name: resolved.member.name,
            color: resolved.member.color,
          },
        } as unknown as { action: "proceed" };
      }

      const deterministicId =
        ctx.queuedMessages.length > 0
          ? `attr_queued_${ctx.queuedMessages.map((msg) => msg.id).join("_")}`
          : undefined;

      const attribution = store.recordAttribution({
        id: deterministicId,
        threadId: ctx.thread.id,
        projectId: ctx.project.id,
        member: resolved.member,
        promptPreview: truncatePromptPreview(
          resolved.cleanBody || ctx.input.text,
        ),
        tagged: resolved.tagged,
        source: resolved.source,
        now: now(),
      });

      bb.realtime.publish("attribution", {
        type: "attribution.recorded",
        attribution,
      });
      bb.rpc.experimental_invalidate([
        `attribution:${ctx.thread.id}`,
        `presence:${ctx.thread.id}`,
      ]);

      return {
        action: "proceed",
        author: {
          slug: resolved.member.slug,
          name: resolved.member.name,
          color: resolved.member.color,
        },
      } as unknown as { action: "proceed" };
    });

    // --- Dynamic Agent Context Contribution ---

    bb.agents.contributeInstructions(({ threadId }) => {
      const entries = presence.getThreadPresence(threadId);
      const recent = store.listAttributionsByThread(threadId, 3);
      const recentChat = store.listChatMessages(threadId, 3);
      const agentEnabled = store.isAgentEnabled(threadId);
      return buildMultiplayerAgentInstructions({
        presenceEntries: entries,
        latestAttribution: recent[0] ?? null,
        recentAttributions: recent,
        recentChatMessages: recentChat,
        agentEnabled,
      });
    });

    bb.events.on("thread.deleted", ({ thread }) => {
      if (presence.clearThread(thread.id)) {
        publishPresenceUpdate(thread.id);
      }
    });

    bb.events.on("thread.archived", ({ thread }) => {
      if (presence.clearThread(thread.id)) {
        publishPresenceUpdate(thread.id);
      }
    });

    bb.background.service("presence-reaper", {
      async start(signal) {
        while (!signal.aborted) {
          await sleepAbortable(reaperIntervalMs, signal);
          if (signal.aborted) break;
          const expiredThreads = presence.pruneExpired();
          for (const threadId of expiredThreads) {
            publishPresenceUpdate(threadId);
          }
        }
      },
    });

    // --- CLI: `bb multiplayer ...` ---

    bb.cli.register(
      defineCli({
        name: "multiplayer",
        summary:
          "Manage BB multiplayer invites, team profiles, live presence, and device sessions",
        commands: {
          status: cliCommand({
            summary:
              "Show online team members, bound devices, active threads, and recent attributions",
            options: {
              json: {
                type: "boolean",
                description: "Emit machine-readable JSON",
              },
            },
            async run(input) {
              const status = buildStatus();
              if (input.options.json) {
                return {
                  exitCode: 0,
                  stdout: JSON.stringify(status, null, 2),
                };
              }
              return {
                exitCode: 0,
                stdout: formatStatusReport(status),
              };
            },
          }),
          members: cliCommand({
            summary: "List all configured multiplayer team profiles",
            options: {
              json: {
                type: "boolean",
                description: "Emit machine-readable JSON",
              },
            },
            async run(input) {
              const members = store.listMembers();
              if (input.options.json) {
                return {
                  exitCode: 0,
                  stdout: JSON.stringify({ members }, null, 2),
                };
              }
              return {
                exitCode: 0,
                stdout: formatMembersTable(members),
              };
            },
          }),
          "add-member": cliCommand({
            summary: "Add or update a multiplayer team member profile",
            positionals: [
              {
                name: "slug",
                description: "Short unique member slug (e.g. alex)",
                required: true,
              },
              {
                name: "name",
                description: "Display name (e.g. Alex)",
                required: true,
              },
            ],
            options: {
              role: {
                type: "enum",
                values: ["owner", "member"],
                default: "member",
                description: "Team role (owner or member)",
              },
              color: {
                type: "string",
                description: "Avatar hex color (e.g. #ec4899)",
              },
              projects: {
                type: "string",
                description:
                  "Comma-separated allowed project IDs/names, or '*' for all",
              },
              json: {
                type: "boolean",
                description: "Emit machine-readable JSON",
              },
            },
            async run(input) {
              const slug = normalizeMemberSlug(input.positionals.slug);
              if (!slug) {
                throw new PluginCliError(
                  `Invalid member slug "${input.positionals.slug}".`,
                  {
                    code: "invalid_slug",
                    hint: "Use lowercase letters, digits, or dashes (e.g. alex).",
                  },
                );
              }
              if (
                input.options.color !== undefined &&
                !isValidHexColor(input.options.color)
              ) {
                throw new PluginCliError(
                  `Invalid hex color "${input.options.color}".`,
                  {
                    code: "invalid_color",
                    hint: "Provide a 6-digit hex color like #ec4899.",
                  },
                );
              }

              const allowedProjects = input.options.projects
                ? input.options.projects
                    .split(",")
                    .map((item) => item.trim())
                    .filter((item) => item.length > 0)
                : undefined;

              const member = addOrUpdateMember({
                slug,
                name: input.positionals.name,
                role: input.options.role,
                color: input.options.color,
                allowedProjects,
              });

              if (input.options.json) {
                return {
                  exitCode: 0,
                  stdout: JSON.stringify(member, null, 2),
                };
              }

              return {
                exitCode: 0,
                stdout: `Saved member ${member.name} (@${member.slug}) role=${member.role} color=${member.color} projects=[${member.allowedProjects.join(", ")}]`,
              };
            },
          }),
          invite: cliCommand({
            summary:
              "Generate a one-time personal invite link that permanently binds a browser/phone to a member",
            positionals: [
              {
                name: "slug",
                description: "Team member slug (e.g. hank, sami)",
                required: true,
              },
            ],
            options: {
              "ttl-hours": {
                type: "integer",
                min: 1,
                max: 720,
                default: DEFAULT_INVITE_TTL_HOURS,
                description: "Hours until this one-time invite expires (1-720)",
              },
              "base-url": {
                type: "string",
                description:
                  "Override BB base URL (defaults to BB_APP_URL or loopback server URL)",
              },
              json: {
                type: "boolean",
                description: "Emit machine-readable JSON",
              },
            },
            async run(input) {
              const slug = normalizeMemberSlug(input.positionals.slug);
              const member = store.getMember(slug);
              if (!member) {
                throw new PluginCliError(
                  `Unknown multiplayer member "${input.positionals.slug}".`,
                  {
                    code: "member_not_found",
                    hint: "Run `bb multiplayer members` to list members or `bb multiplayer add-member <slug> <name>` to add one.",
                  },
                );
              }

              const issued = store.createInvite({
                memberSlug: member.slug,
                ttlHours: input.options["ttl-hours"],
                now: now(),
              });
              const baseUrl = resolveInviteBaseUrl(input.options["base-url"]);
              const joinUrl = `${baseUrl}/api/v1/plugins/${bb.pluginId}/http/join?token=${encodeURIComponent(issued.token)}`;

              if (input.options.json) {
                return {
                  exitCode: 0,
                  stdout: JSON.stringify(
                    {
                      inviteId: issued.id,
                      member: issued.member,
                      joinUrl,
                      expiresAt: issued.expiresAt,
                    },
                    null,
                    2,
                  ),
                };
              }

              const lines = [
                `One-time invite link for ${member.name} (@${member.slug}):`,
                `  ${joinUrl}`,
                "",
                `  expires: ${new Date(issued.expiresAt).toISOString()}`,
                "  Opening this link binds that browser/phone permanently to this identity.",
              ];
              return { exitCode: 0, stdout: lines.join("\n") };
            },
          }),
          sessions: cliCommand({
            summary: "List active bound device sessions",
            options: {
              all: {
                type: "boolean",
                description: "Include revoked device sessions",
              },
              json: {
                type: "boolean",
                description: "Emit machine-readable JSON",
              },
            },
            async run(input) {
              const sessions = store.listDeviceSessions(
                Boolean(input.options.all),
              );
              if (input.options.json) {
                return {
                  exitCode: 0,
                  stdout: JSON.stringify({ sessions }, null, 2),
                };
              }
              if (sessions.length === 0) {
                return {
                  exitCode: 0,
                  stdout:
                    "No bound device sessions yet. Generate an invite with `bb multiplayer invite <slug>`.",
                };
              }
              const lines = ["Bound Device Sessions:"];
              for (const session of sessions) {
                const state = session.revokedAt ? "revoked" : "active";
                lines.push(
                  `  ${session.id}  @${session.memberSlug.padEnd(10)} ${session.label.padEnd(20)} [${state}]`,
                );
              }
              return { exitCode: 0, stdout: lines.join("\n") };
            },
          }),
          "revoke-session": cliCommand({
            summary: "Revoke a bound device session by ID",
            positionals: [
              {
                name: "sessionId",
                description: "Device session ID from `bb multiplayer sessions`",
                required: true,
              },
            ],
            async run(input) {
              const revoked = store.revokeDeviceSession(
                input.positionals.sessionId,
                now(),
              );
              if (!revoked) {
                throw new PluginCliError(
                  `Device session "${input.positionals.sessionId}" not found or already revoked.`,
                  {
                    code: "session_not_found",
                    hint: "Run `bb multiplayer sessions` to view active device session IDs.",
                  },
                );
              }
              return {
                exitCode: 0,
                stdout: `Revoked device session ${input.positionals.sessionId}.`,
              };
            },
          }),
        },
      }),
    );

    bb.onDispose(async () => {
      bb.log.info("BB Multiplayer plugin disposed");
    });

    bb.log.info(
      `BB Multiplayer plugin loaded (${store.listMembers().length} team profiles, ${Math.round(presenceTtlMs / 1000)}s presence TTL)`,
    );
  };
}

export default createMultiplayerPlugin();
