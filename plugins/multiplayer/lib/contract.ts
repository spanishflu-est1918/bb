import type { PluginRpcContract } from "@get-bb/plugin-sdk/app";
import { z } from "zod";

export const DEFAULT_PRESENCE_TTL_MS = 30_000;
export const HEARTBEAT_INTERVAL_MS = 10_000;
export const TYPING_IDLE_TIMEOUT_MS = 4_000;
export const DEFAULT_INVITE_TTL_HOURS = 72;
export const DEVICE_COOKIE_NAME = "bb_mp_device";

export const memberRoleSchema = z.enum(["owner", "member"]);
export type MemberRole = z.infer<typeof memberRoleSchema>;

export const presenceStateSchema = z.enum(["viewing", "typing"]);
export type PresenceState = z.infer<typeof presenceStateSchema>;

export const attributionSourceSchema = z.enum([
  "device-session",
  "tag",
  "submission",
  "presence-typing",
  "presence-viewing",
  "default",
]);
export type AttributionSource = z.infer<typeof attributionSourceSchema>;

export const chatMessageOriginSchema = z.enum(["chat", "composer-agent-off"]);
export type ChatMessageOrigin = z.infer<typeof chatMessageOriginSchema>;

export const memberProfileSchema = z.object({
  slug: z.string(),
  name: z.string(),
  color: z.string(),
  role: memberRoleSchema,
  allowedProjects: z.array(z.string()),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type MemberProfile = z.infer<typeof memberProfileSchema>;

export const presenceEntrySchema = z.object({
  threadId: z.string(),
  memberSlug: z.string(),
  memberName: z.string(),
  color: z.string(),
  role: memberRoleSchema,
  state: presenceStateSchema,
  projectId: z.string().nullable(),
  updatedAt: z.number(),
  expiresAt: z.number(),
});
export type PresenceEntry = z.infer<typeof presenceEntrySchema>;

export const promptAttributionSchema = z.object({
  id: z.string(),
  threadId: z.string(),
  projectId: z.string(),
  memberSlug: z.string(),
  memberName: z.string(),
  color: z.string(),
  promptPreview: z.string(),
  tagged: z.boolean(),
  source: attributionSourceSchema,
  createdAt: z.number(),
});
export type PromptAttribution = z.infer<typeof promptAttributionSchema>;

export const chatMessageSchema = z.object({
  id: z.string(),
  threadId: z.string(),
  memberSlug: z.string(),
  memberName: z.string(),
  color: z.string(),
  body: z.string(),
  mentions: z.array(z.string()),
  origin: chatMessageOriginSchema,
  createdAt: z.number(),
});
export type ChatMessage = z.infer<typeof chatMessageSchema>;

export const deviceSessionInfoSchema = z.object({
  id: z.string(),
  memberSlug: z.string(),
  label: z.string(),
  createdAt: z.number(),
  lastSeenAt: z.number(),
  revokedAt: z.number().nullable(),
});
export type DeviceSessionInfo = z.infer<typeof deviceSessionInfoSchema>;

export const whoamiResultSchema = z.object({
  bound: z.boolean(),
  sessionId: z.string().nullable(),
  member: memberProfileSchema,
});
export type WhoamiResult = z.infer<typeof whoamiResultSchema>;

export const activeThreadPresenceSchema = z.object({
  threadId: z.string(),
  projectId: z.string().nullable(),
  agentEnabled: z.boolean(),
  entries: z.array(presenceEntrySchema),
});
export type ActiveThreadPresence = z.infer<typeof activeThreadPresenceSchema>;

export const multiplayerStatusSchema = z.object({
  presenceTtlMs: z.number(),
  memberCount: z.number(),
  onlineMemberCount: z.number(),
  onlineMembers: z.array(memberProfileSchema),
  activeThreadCount: z.number(),
  activeThreads: z.array(activeThreadPresenceSchema),
  activeDeviceSessionCount: z.number(),
  pendingInviteCount: z.number(),
  chatMessageCount: z.number(),
  attributionCount: z.number(),
  recentAttributions: z.array(promptAttributionSchema),
});
export type MultiplayerStatus = z.infer<typeof multiplayerStatusSchema>;

export interface BuiltinMemberSeed {
  readonly slug: string;
  readonly name: string;
  readonly color: string;
  readonly role: MemberRole;
  readonly allowedProjects: readonly string[];
}

export const DEFAULT_MEMBERS: readonly BuiltinMemberSeed[] = [
  {
    slug: "gorka",
    name: "Gorka",
    color: "#6366f1",
    role: "owner",
    allowedProjects: ["*"],
  },
  {
    slug: "hank",
    name: "Hank",
    color: "#10b981",
    role: "member",
    allowedProjects: ["*"],
  },
  {
    slug: "sami",
    name: "Sami",
    color: "#f59e0b",
    role: "member",
    allowedProjects: ["*"],
  },
] as const;

export const DEFAULT_AVATAR_PALETTE: readonly string[] = [
  "#6366f1",
  "#10b981",
  "#f59e0b",
  "#ec4899",
  "#0ea5e9",
  "#8b5cf6",
  "#ef4444",
  "#14b8a6",
] as const;

export function normalizeMemberSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function isValidHexColor(value: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(value.trim());
}

export function pickMemberColor(slug: string): string {
  const normalized = normalizeMemberSlug(slug);
  let hash = 0;
  for (let i = 0; i < normalized.length; i += 1) {
    hash = (hash * 31 + normalized.charCodeAt(i)) >>> 0;
  }
  return DEFAULT_AVATAR_PALETTE[hash % DEFAULT_AVATAR_PALETTE.length]!;
}

export function getMemberInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 0);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 1).toUpperCase();
  return `${parts[0]!.slice(0, 1)}${parts[parts.length - 1]!.slice(0, 1)}`.toUpperCase();
}

export function formatPresenceEntryLabel(
  entry: Pick<PresenceEntry, "memberName" | "state">,
): string {
  return entry.state === "typing"
    ? `${entry.memberName} (typing...)`
    : entry.memberName;
}

export function formatPresenceSummary(
  entries: readonly Pick<PresenceEntry, "memberName" | "state">[],
): string {
  if (entries.length === 0) return "";
  return entries.map(formatPresenceEntryLabel).join(" · ");
}

export function extractMentions(text: string): string[] {
  const found = new Set<string>();
  const re = /(^|[^A-Za-z0-9_])@([A-Za-z0-9_-]{1,40})\b/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const token = match[2]?.trim().toLowerCase();
    if (token) found.add(token);
  }
  return Array.from(found);
}

export function hasExplicitAgentWake(text: string): boolean {
  return /(^|[^A-Za-z0-9_])@agent\b/i.test(text);
}

export const rpcContract = {
  whoami: {
    input: z
      .object({
        deviceToken: z.string().nullable().optional(),
      })
      .strict(),
    output: whoamiResultSchema,
    tags: () => ["members"],
  },
  listMembers: {
    input: z.null(),
    output: z.object({
      members: z.array(memberProfileSchema),
    }),
    tags: () => ["members"],
  },
  createInvite: {
    input: z.object({
      memberSlug: z.string().min(1).max(48),
      deviceToken: z.string().min(1).optional(),
      baseUrl: z.string().min(1).optional(),
    }),
    output: z.object({
      memberSlug: z.string(),
      inviteUrl: z.string(),
      expiresAt: z.number().int().positive(),
    }),
  },
  addMember: {
    input: z
      .object({
        slug: z.string().min(1).max(48),
        name: z.string().min(1).max(80),
        color: z.string().optional(),
        role: memberRoleSchema.optional(),
        allowedProjects: z.array(z.string().min(1)).optional(),
      })
      .strict(),
    output: memberProfileSchema,
  },
  heartbeat: {
    input: z
      .object({
        threadId: z.string().min(1),
        deviceToken: z.string().nullable().optional(),
        memberSlug: z.string().min(1).optional(),
        state: presenceStateSchema,
        projectId: z.string().nullable().optional(),
      })
      .strict(),
    output: z.object({
      threadId: z.string(),
      memberSlug: z.string(),
      entries: z.array(presenceEntrySchema),
      expiresAt: z.number(),
    }),
  },
  leave: {
    input: z
      .object({
        threadId: z.string().min(1),
        deviceToken: z.string().nullable().optional(),
        memberSlug: z.string().min(1).optional(),
      })
      .strict(),
    output: z.object({
      threadId: z.string(),
      removed: z.boolean(),
      entries: z.array(presenceEntrySchema),
    }),
  },
  threadPresence: {
    input: z.object({ threadId: z.string().min(1) }).strict(),
    output: z.object({
      threadId: z.string(),
      agentEnabled: z.boolean(),
      chatCount: z.number(),
      entries: z.array(presenceEntrySchema),
      recentAttributions: z.array(promptAttributionSchema),
    }),
    tags: ({ threadId }: { threadId: string }) => [
      "presence",
      `presence:${threadId}`,
      `thread-settings:${threadId}`,
      `attribution:${threadId}`,
      `chat:${threadId}`,
    ],
  },
  threadsPresence: {
    input: z.object({ keys: z.array(z.string()) }).strict(),
    output: z.record(z.string(), z.array(presenceEntrySchema)),
    keyTags: (key: string) => ["presence", `presence:${key}`],
  },
  setAgentEnabled: {
    input: z
      .object({
        threadId: z.string().min(1),
        enabled: z.boolean(),
        deviceToken: z.string().nullable().optional(),
        memberSlug: z.string().min(1).optional(),
      })
      .strict(),
    output: z.object({
      threadId: z.string(),
      agentEnabled: z.boolean(),
      updatedBy: z.string(),
      updatedAt: z.number(),
    }),
  },
  listChatMessages: {
    input: z
      .object({
        threadId: z.string().min(1),
        limit: z.number().int().min(1).max(200).optional(),
      })
      .strict(),
    output: z.object({
      threadId: z.string(),
      agentEnabled: z.boolean(),
      messages: z.array(chatMessageSchema),
    }),
    tags: ({ threadId }: { threadId: string }) => [
      `chat:${threadId}`,
      `thread-settings:${threadId}`,
    ],
  },
  sendChatMessage: {
    input: z
      .object({
        threadId: z.string().min(1),
        body: z.string().min(1).max(4000),
        deviceToken: z.string().nullable().optional(),
        memberSlug: z.string().min(1).optional(),
      })
      .strict(),
    output: chatMessageSchema,
  },
  threadAttributions: {
    input: z
      .object({
        threadId: z.string().min(1),
        limit: z.number().int().min(1).max(100).optional(),
      })
      .strict(),
    output: z.object({
      threadId: z.string(),
      attributions: z.array(promptAttributionSchema),
    }),
    tags: ({ threadId }: { threadId: string }) => [`attribution:${threadId}`],
  },
  status: {
    input: z.null(),
    output: multiplayerStatusSchema,
    tags: () => ["members", "presence"],
  },
} satisfies PluginRpcContract;
