import { useEffect, useMemo, useRef, useState } from "react";
import {
  definePluginApp,
  experimental_usePluginId,
  experimental_useRpcKeyedQuery,
  experimental_useRpcQuery,
  useComposer,
  useRealtime,
  useRealtimeConnectionState,
  useRpc,
  type ExperimentalThreadHeaderRowProps,
  type ExperimentalThreadRowMetadataDataInput,
  type ExperimentalThreadRowMetadataProps,
  type PluginComposerApi,
} from "@get-bb/plugin-sdk/app";
import {
  formatAttributedPrompt,
  shiftRangesByPrefix,
} from "./lib/attribution.js";
import {
  getCachedBoundIdentity,
  useBoundIdentity,
} from "./lib/client-identity.js";
import {
  DEFAULT_MEMBERS,
  HEARTBEAT_INTERVAL_MS,
  TYPING_IDLE_TIMEOUT_MS,
  formatPresenceSummary,
  getMemberInitials,
  rpcContract,
  type ChatMessage,
  type MemberProfile,
  type PresenceEntry,
} from "./lib/contract.js";

type ThreadsPresenceMap = Record<string, PresenceEntry[]> | undefined;

interface PresenceSignalPayload {
  type?: string;
  threadId?: string;
  entries?: PresenceEntry[];
}

interface ThreadSettingsSignalPayload {
  type?: string;
  threadId?: string;
  agentEnabled?: boolean;
}

interface ChatSignalPayload {
  type?: string;
  threadId?: string;
  message?: ChatMessage;
}

let activeRoleSyncMounts = 0;

function useSyncMultiplayerRoleStyle(
  role: MemberProfile["role"],
  slug: string,
): void {
  useEffect(() => {
    if (typeof document === "undefined") return;
    activeRoleSyncMounts += 1;
    document.documentElement.dataset.bbMpRole = role;
    document.documentElement.dataset.bbMpSlug = slug;

    return () => {
      activeRoleSyncMounts = Math.max(0, activeRoleSyncMounts - 1);
      if (activeRoleSyncMounts === 0) {
        delete document.documentElement.dataset.bbMpRole;
        delete document.documentElement.dataset.bbMpSlug;
      }
    };
  }, [role, slug]);
}

function MultiplayerRoleStyleOverlay() {
  const pluginId = experimental_usePluginId();
  const { member } = useBoundIdentity(pluginId);
  useSyncMultiplayerRoleStyle(member.role, member.slug);
  return null;
}

function formatShortTime(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function tagDraftWithMember(
  composer: PluginComposerApi,
  member: Pick<MemberProfile, "slug" | "name">,
): void {
  composer.replace((current) => {
    const formatted = formatAttributedPrompt(member, current.text);
    if (formatted.alreadyTagged) return current;
    return {
      text: formatted.text,
      mentions: shiftRangesByPrefix(current.mentions, formatted.prefixLength),
    };
  });
}

async function tagAndSubmitComposer(composer: PluginComposerApi): Promise<void> {
  const identity = getCachedBoundIdentity();
  if (!composer.isEmpty) {
    tagDraftWithMember(composer, identity.member);
  }
  await composer.submit({
    experimental_data: {
      memberSlug: identity.member.slug,
      ...(identity.deviceToken ? { deviceToken: identity.deviceToken } : {}),
    },
  });
}

function renderHighlightedBody(
  body: string,
  membersBySlug: ReadonlyMap<string, MemberProfile>,
) {
  const parts = body.split(/(@[A-Za-z0-9_-]{1,40}\b)/g);
  return parts.map((part, idx) => {
    if (!part.startsWith("@") || part.length < 2) {
      return <span key={idx}>{part}</span>;
    }
    const token = part.slice(1).toLowerCase();
    const isAgent = token === "agent";
    const matched = membersBySlug.get(token);

    if (isAgent) {
      return (
        <span
          key={idx}
          className="inline-flex items-center rounded bg-primary/15 px-1 py-0.2 font-medium text-primary"
        >
          {part}
        </span>
      );
    }

    if (matched) {
      return (
        <span
          key={idx}
          className="inline-flex items-center gap-1 rounded bg-muted px-1 py-0.2 font-medium text-foreground"
        >
          <span
            className="inline-block h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: matched.color }}
            aria-hidden="true"
          />
          {part}
        </span>
      );
    }

    return (
      <span key={idx} className="font-medium text-foreground/90">
        {part}
      </span>
    );
  });
}

// --- 1. Sidebar Thread Row Presence Dots ---

function useSidebarThreadsPresence({
  threads,
}: ExperimentalThreadRowMetadataDataInput): ThreadsPresenceMap {
  const keys = threads.map((thread) => thread.id);
  return experimental_useRpcKeyedQuery({
    contract: rpcContract,
    method: "threadsPresence",
    keys,
    enabled: keys.length > 0,
  }).data;
}

function ThreadPresenceRowDots({
  thread,
  data,
}: ExperimentalThreadRowMetadataProps<ThreadsPresenceMap>) {
  const entries = data?.[thread.id];
  if (!entries || entries.length === 0) return null;

  const visible = entries.slice(0, 4);
  const overflow = entries.length - visible.length;
  const typingEntries = entries.filter((entry) => entry.state === "typing");
  const summary = formatPresenceSummary(entries);

  return (
    <span
      className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
      title={`Live in thread: ${summary}`}
      aria-label={`Live in thread: ${summary}`}
    >
      <span className="inline-flex shrink-0 items-center -space-x-1">
        {visible.map((entry) => (
          <span
            key={entry.memberSlug}
            className="relative inline-flex h-2 w-2 rounded-full ring-1 ring-background"
            style={{ backgroundColor: entry.color }}
          >
            {entry.state === "typing" ? (
              <span
                className="absolute inset-0 animate-ping rounded-full opacity-60"
                style={{ backgroundColor: entry.color }}
              />
            ) : null}
          </span>
        ))}
      </span>
      <span className="truncate text-[11px]">
        {typingEntries.length > 0
          ? `${typingEntries.map((entry) => entry.memberName).join(", ")} typing…`
          : overflow > 0
            ? `${entries.length} live`
            : visible.map((entry) => entry.memberName).join(" · ")}
      </span>
    </span>
  );
}

// --- 2. Thread Header Row: Presence Pills + Agent ON/OFF + Team Chat (Zero Switcher) ---

function OwnerInvitePopover({
  pluginId: _pluginId,
  deviceToken,
}: {
  pluginId: string;
  deviceToken: string | null;
}) {
  const rpc = useRpc<typeof rpcContract>();
  const [open, setOpen] = useState(false);
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);
  const [busySlug, setBusySlug] = useState<string | null>(null);

  const membersQuery = experimental_useRpcQuery({
    contract: rpcContract,
    method: "listMembers",
    input: null,
  });

  const handleCopyInvite = async (slug: string) => {
    setBusySlug(slug);
    try {
      const origin =
        typeof window !== "undefined" &&
        window.location.origin.startsWith("http")
          ? window.location.origin
          : undefined;
      const result = await rpc.call("createInvite", {
        memberSlug: slug,
        ...(deviceToken ? { deviceToken } : {}),
        ...(origin ? { baseUrl: origin } : {}),
      });
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(result.inviteUrl);
      }
      setCopiedSlug(slug);
      setTimeout(() => {
        setCopiedSlug((prev) => (prev === slug ? null : prev));
      }, 2200);
    } catch {
      // ignore transient errors
    } finally {
      setBusySlug(null);
    }
  };

  const members = membersQuery.data?.members ?? [];

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2.5 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:bg-muted"
        data-testid="invite-team-button"
        title="Mint 1-click personal invite links for teammates"
      >
        <span>Invite</span>
      </button>

      {open ? (
        <div
          className="absolute right-0 top-7 z-50 w-64 rounded-xl border border-border bg-popover p-2.5 shadow-lg"
          data-testid="invite-team-popover"
        >
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-foreground">
              Team Invite Links
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              ✕
            </button>
          </div>
          <div className="space-y-1.5">
            {members.map((m) => (
              <div
                key={m.slug}
                className="flex items-center justify-between gap-2 rounded-lg bg-muted/40 px-2 py-1.5"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <span
                    className="inline-block h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: m.color }}
                    aria-hidden="true"
                  />
                  <span className="truncate text-xs font-medium text-foreground">
                    {m.name}
                  </span>
                </span>
                <button
                  type="button"
                  disabled={busySlug === m.slug}
                  onClick={() => void handleCopyInvite(m.slug)}
                  className="shrink-0 rounded-md border border-border bg-background px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-muted disabled:opacity-50"
                >
                  {copiedSlug === m.slug
                    ? "Copied!"
                    : busySlug === m.slug
                      ? "..."
                      : "Copy link"}
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function MultiplayerPresenceHeaderRow({
  threadId,
  projectId,
}: ExperimentalThreadHeaderRowProps) {
  const pluginId = experimental_usePluginId();
  const rpc = useRpc<typeof rpcContract>();
  const connectionState = useRealtimeConnectionState();

  const { deviceToken, member, bound } = useBoundIdentity(pluginId);
  useSyncMultiplayerRoleStyle(member.role, member.slug);

  const presenceQuery = experimental_useRpcQuery({
    contract: rpcContract,
    method: "threadPresence",
    input: { threadId },
  });

  const [liveEntries, setLiveEntries] = useState<PresenceEntry[] | null>(null);
  const [agentEnabled, setAgentEnabled] = useState<boolean>(true);
  const [isTogglingAgent, setIsTogglingAgent] = useState(false);
  const previousConnectionRef = useRef(connectionState);

  useEffect(() => {
    setLiveEntries(null);
  }, [threadId]);

  useEffect(() => {
    if (presenceQuery.data) {
      setLiveEntries(presenceQuery.data.entries);
      setAgentEnabled(presenceQuery.data.agentEnabled);
    }
  }, [presenceQuery.data]);

  useRealtime("presence", (payload) => {
    const signal = payload as PresenceSignalPayload | null;
    if (
      signal &&
      signal.threadId === threadId &&
      Array.isArray(signal.entries)
    ) {
      setLiveEntries(signal.entries);
    }
  });

  useRealtime("thread-settings", (payload) => {
    const signal = payload as ThreadSettingsSignalPayload | null;
    if (
      signal &&
      signal.threadId === threadId &&
      typeof signal.agentEnabled === "boolean"
    ) {
      setAgentEnabled(signal.agentEnabled);
    }
  });

  useEffect(() => {
    let cancelled = false;

    const sendViewingHeartbeat = async () => {
      try {
        const res = await rpc.call("heartbeat", {
          threadId,
          ...(deviceToken ? { deviceToken } : { memberSlug: member.slug }),
          state: "viewing",
          projectId,
        });
        if (!cancelled) {
          setLiveEntries(res.entries);
        }
      } catch {
        // Ignore transient network errors; next heartbeat recovers.
      }
    };

    void sendViewingHeartbeat();

    const interval = setInterval(() => {
      void sendViewingHeartbeat();
    }, HEARTBEAT_INTERVAL_MS);

    const onPageHide = () => {
      void rpc
        .call("leave", {
          threadId,
          ...(deviceToken ? { deviceToken } : { memberSlug: member.slug }),
        })
        .catch(() => {});
    };

    if (typeof window !== "undefined") {
      window.addEventListener("pagehide", onPageHide);
    }

    return () => {
      cancelled = true;
      clearInterval(interval);
      if (typeof window !== "undefined") {
        window.removeEventListener("pagehide", onPageHide);
      }
      void rpc
        .call("leave", {
          threadId,
          ...(deviceToken ? { deviceToken } : { memberSlug: member.slug }),
        })
        .catch(() => {});
    };
  }, [rpc, threadId, projectId, deviceToken, member.slug]);

  useEffect(() => {
    const previous = previousConnectionRef.current;
    previousConnectionRef.current = connectionState;
    if (previous !== "connected" && connectionState === "connected") {
      void rpc
        .call("heartbeat", {
          threadId,
          ...(deviceToken ? { deviceToken } : { memberSlug: member.slug }),
          state: "viewing",
          projectId,
        })
        .then((res) => setLiveEntries(res.entries))
        .catch(() => {});
    }
  }, [connectionState, rpc, threadId, projectId, deviceToken, member.slug]);

  const entries = useMemo<PresenceEntry[]>(() => {
    if (liveEntries && liveEntries.length > 0) return liveEntries;
    if (presenceQuery.data?.entries && presenceQuery.data.entries.length > 0) {
      return presenceQuery.data.entries;
    }
    return [
      {
        threadId,
        memberSlug: member.slug,
        memberName: member.name,
        color: member.color,
        role: member.role,
        state: "viewing",
        projectId,
        updatedAt: Date.now(),
        expiresAt: Date.now() + 30_000,
      },
    ];
  }, [liveEntries, presenceQuery.data?.entries, threadId, projectId, member]);

  const handleToggleAgent = async () => {
    if (isTogglingAgent) return;
    const nextEnabled = !agentEnabled;
    setAgentEnabled(nextEnabled);
    setIsTogglingAgent(true);
    try {
      const updated = await rpc.call("setAgentEnabled", {
        threadId,
        enabled: nextEnabled,
        ...(deviceToken ? { deviceToken } : { memberSlug: member.slug }),
      });
      setAgentEnabled(updated.agentEnabled);
    } catch {
      setAgentEnabled(!nextEnabled);
    } finally {
      setIsTogglingAgent(false);
    }
  };

  const summaryText = formatPresenceSummary(entries);

  return (
    <div
      className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/25 px-3 py-1.5 text-xs sm:px-4"
      data-testid="multiplayer-presence-bar"
    >
      <div
        className="flex min-w-0 flex-wrap items-center gap-1.5"
        aria-label={`Present in thread: ${summaryText}`}
      >
        {entries.map((entry, index) => {
          const isSelf = entry.memberSlug === member.slug;
          const isTyping = entry.state === "typing";
          return (
            <span
              key={entry.memberSlug}
              className="inline-flex items-center gap-1.5"
            >
              {index > 0 ? (
                <span aria-hidden="true" className="text-muted-foreground/50">
                  ·
                </span>
              ) : null}
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 transition-colors ${
                  isSelf
                    ? "border-border bg-background text-foreground shadow-2xs"
                    : "border-border/50 bg-muted/50 text-foreground"
                }`}
                title={`${entry.memberName} (${entry.role}) — ${entry.state}`}
              >
                <span
                  className="relative inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-semibold text-white"
                  style={{ backgroundColor: entry.color }}
                  aria-hidden="true"
                >
                  {getMemberInitials(entry.memberName)}
                  {isTyping ? (
                    <span
                      className="absolute -right-0.5 -bottom-0.5 h-2 w-2 animate-pulse rounded-full ring-1 ring-background"
                      style={{ backgroundColor: entry.color }}
                    />
                  ) : null}
                </span>
                <span className="font-medium">{entry.memberName}</span>
                {isTyping ? (
                  <span className="text-muted-foreground italic">
                    (typing...)
                  </span>
                ) : null}
              </span>
            </span>
          );
        })}
      </div>

      <div className="relative flex shrink-0 items-center gap-1.5">
        {member.role === "owner" ? (
          <OwnerInvitePopover pluginId={pluginId} deviceToken={deviceToken} />
        ) : null}
        <button
          type="button"
          role="switch"
          aria-checked={agentEnabled}
          aria-label={`Agent ${agentEnabled ? "ON" : "OFF"}`}
          disabled={isTogglingAgent}
          onClick={() => void handleToggleAgent()}
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
            agentEnabled
              ? "border-border bg-background text-foreground hover:bg-muted"
              : "border-border bg-muted text-muted-foreground hover:text-foreground"
          }`}
          title={
            agentEnabled
              ? "Agent is ON — prompts wake the AI agent. Click to pause for human-only Team Chat."
              : "Agent is OFF — prompts route to Team Chat unless @agent is mentioned. Click to re-enable AI."
          }
        >
          <span
            className="inline-block h-2 w-2 rounded-full transition-colors"
            style={{
              backgroundColor: agentEnabled ? "#10b981" : "#94a3b8",
            }}
            aria-hidden="true"
          />
          <span>Agent: {agentEnabled ? "ON" : "OFF"}</span>
        </button>

        <span
          className="hidden items-center gap-1 rounded-full border border-border/60 bg-background/60 px-2 py-0.5 text-[11px] text-muted-foreground sm:inline-flex"
          title={
            bound
              ? `Signed in as ${member.name} (@${member.slug}) via personal invite link`
              : `Host session: ${member.name} (@${member.slug})`
          }
          data-testid="bound-identity-pill"
        >
          <span
            className="inline-block h-2 w-2 rounded-full"
            style={{ backgroundColor: member.color }}
            aria-hidden="true"
          />
          <span className="font-medium text-foreground">{member.name}</span>
        </span>
      </div>
    </div>
  );
}

// --- 3. Single Unified Composer Banner (Inline Agent-OFF Messages + Typing) ---

function ComposerTypingAndAgentBanner() {
  const pluginId = experimental_usePluginId();
  const rpc = useRpc<typeof rpcContract>();
  const composer = useComposer();
  const { deviceToken, member } = useBoundIdentity(pluginId);
  useSyncMultiplayerRoleStyle(member.role, member.slug);

  const threadId =
    composer.scope.kind === "thread" ? composer.scope.threadId : null;
  const projectId =
    composer.scope.kind === "thread" ? composer.scope.projectId : null;

  const presenceQuery = experimental_useRpcQuery({
    contract: rpcContract,
    method: "threadPresence",
    input: { threadId: threadId ?? "__none__" },
    enabled: Boolean(threadId),
  });

  const membersQuery = experimental_useRpcQuery({
    contract: rpcContract,
    method: "listMembers",
    input: null,
  });

  const chatQuery = experimental_useRpcQuery({
    contract: rpcContract,
    method: "listChatMessages",
    input: { threadId: threadId ?? "__none__", limit: 50 },
    enabled: Boolean(threadId),
  });

  const [agentEnabled, setAgentEnabled] = useState(true);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const lastTextRef = useRef(composer.text);
  const lastTypingSentAtRef = useRef(0);
  const isTypingRef = useRef(false);
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);

  const members: readonly MemberProfile[] = useMemo(() => {
    const remote = membersQuery.data?.members;
    if (remote && remote.length > 0) return remote;
    return DEFAULT_MEMBERS.map((seed) => ({
      slug: seed.slug,
      name: seed.name,
      color: seed.color,
      role: seed.role,
      allowedProjects: [...seed.allowedProjects],
      createdAt: 0,
      updatedAt: 0,
    }));
  }, [membersQuery.data?.members]);

  const membersBySlug = useMemo(
    () => new Map(members.map((m) => [m.slug, m])),
    [members],
  );

  useEffect(() => {
    if (presenceQuery.data) {
      setAgentEnabled(presenceQuery.data.agentEnabled);
    }
  }, [presenceQuery.data]);

  useEffect(() => {
    if (chatQuery.data) {
      setMessages(chatQuery.data.messages);
      setAgentEnabled(chatQuery.data.agentEnabled);
    }
  }, [chatQuery.data]);

  useRealtime("thread-settings", (payload) => {
    const signal = payload as ThreadSettingsSignalPayload | null;
    if (
      signal &&
      threadId &&
      signal.threadId === threadId &&
      typeof signal.agentEnabled === "boolean"
    ) {
      setAgentEnabled(signal.agentEnabled);
    }
  });

  useRealtime("chat", (payload) => {
    const signal = payload as ChatSignalPayload | null;
    if (!signal || !threadId || signal.threadId !== threadId || !signal.message) {
      return;
    }
    const incoming = signal.message;
    setMessages((prev) => {
      if (prev.some((item) => item.id === incoming.id)) return prev;
      return [...prev, incoming];
    });
  });

  useEffect(() => {
    if (typeof listEndRef.current?.scrollIntoView === "function") {
      listEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages.length]);

  useEffect(() => {
    if (!threadId) return;
    return composer.onSubmitted(() => {
      if (idleTimerRef.current) {
        clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
      isTypingRef.current = false;
      void rpc
        .call("heartbeat", {
          threadId,
          ...(deviceToken ? { deviceToken } : { memberSlug: member.slug }),
          state: "viewing",
          projectId,
        })
        .catch(() => {});
    });
  }, [composer, rpc, threadId, projectId, deviceToken, member.slug]);

  useEffect(() => {
    if (!threadId) return;
    const prevText = lastTextRef.current;
    lastTextRef.current = composer.text;

    if (prevText === composer.text) return;

    if (idleTimerRef.current) {
      clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }

    if (composer.text.trim().length === 0) {
      if (isTypingRef.current) {
        isTypingRef.current = false;
        void rpc
          .call("heartbeat", {
            threadId,
            ...(deviceToken ? { deviceToken } : { memberSlug: member.slug }),
            state: "viewing",
            projectId,
          })
          .catch(() => {});
      }
      return;
    }

    const nowMs = Date.now();
    if (!isTypingRef.current || nowMs - lastTypingSentAtRef.current >= 3_000) {
      isTypingRef.current = true;
      lastTypingSentAtRef.current = nowMs;
      void rpc
        .call("heartbeat", {
          threadId,
          ...(deviceToken ? { deviceToken } : { memberSlug: member.slug }),
          state: "typing",
          projectId,
        })
        .catch(() => {});
    }

    idleTimerRef.current = setTimeout(() => {
      isTypingRef.current = false;
      void rpc
        .call("heartbeat", {
          threadId,
          ...(deviceToken ? { deviceToken } : { memberSlug: member.slug }),
          state: "viewing",
          projectId,
        })
        .catch(() => {});
    }, TYPING_IDLE_TIMEOUT_MS);
  }, [composer.text, rpc, threadId, projectId, deviceToken, member.slug]);

  useEffect(() => {
    return () => {
      if (idleTimerRef.current) {
        clearTimeout(idleTimerRef.current);
      }
    };
  }, []);

  if (!threadId || agentEnabled) {
    return null;
  }

  return (
    <div className="mb-1.5">
      <div
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground"
        data-testid="agent-off-banner"
      >
          <span>
            <strong className="font-medium text-foreground">Agent is OFF</strong>{" "}
            — chatting with teammates only (mention{" "}
            <span className="font-mono text-foreground">@agent</span> to wake
            the AI).
          </span>
          <button
            type="button"
            onClick={() => {
              setAgentEnabled(true);
              void rpc
                .call("setAgentEnabled", {
                  threadId,
                  enabled: true,
                  ...(deviceToken
                    ? { deviceToken }
                    : { memberSlug: member.slug }),
                })
                .catch(() => setAgentEnabled(false));
            }}
            className="rounded bg-primary px-2 py-0.5 text-[11px] font-medium text-primary-foreground hover:opacity-90"
          >
            Turn Agent ON
          </button>
        </div>
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.experimental_appOverlay({
    id: "multiplayer-role-style",
    component: MultiplayerRoleStyleOverlay,
  });

  app.slots.experimental_threadHeaderRow({
    id: "multiplayer-presence-bar",
    order: 5,
    component: MultiplayerPresenceHeaderRow,
  });

  app.slots.experimental_threadRowMetadata<ThreadsPresenceMap>({
    id: "multiplayer-presence-dots",
    order: 15,
    useData: useSidebarThreadsPresence,
    component: ThreadPresenceRowDots,
  });

  app.composer.customize({
    id: "multiplayer-composer",
    scopes: ["thread"],
    banners: [
      {
        id: "typing-and-agent-banner",
        chrome: "bare",
        component: ComposerTypingAndAgentBanner,
      },
    ],
  });
});
