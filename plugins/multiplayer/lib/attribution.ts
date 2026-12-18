import {
  formatPresenceSummary,
  normalizeMemberSlug,
  type AttributionSource,
  type ChatMessage,
  type MemberProfile,
  type PresenceEntry,
  type PromptAttribution,
} from "./contract.js";

const LEADING_TAG_RE = /^\s*\[([A-Za-z0-9 _.-]{1,48})\]:\s*([\s\S]*)$/;

export interface ParsedMemberTag {
  member: MemberProfile;
  body: string;
  rawLabel: string;
}

export function parseLeadingMemberTag(
  text: string,
  members: readonly MemberProfile[],
): ParsedMemberTag | null {
  const match = LEADING_TAG_RE.exec(text);
  if (!match) return null;

  const rawLabel = match[1]!.trim();
  const body = match[2] ?? "";
  const lower = rawLabel.toLowerCase();
  const normalizedSlug = normalizeMemberSlug(rawLabel);

  const member = members.find(
    (candidate) =>
      candidate.slug === normalizedSlug ||
      candidate.name.toLowerCase() === lower,
  );
  if (!member) return null;

  return { member, body, rawLabel };
}

export function formatAttributedPrompt(
  member: Pick<MemberProfile, "name" | "slug">,
  text: string,
): { text: string; prefixLength: number; alreadyTagged: boolean } {
  const trimmedStart = text.trimStart();
  const existingMatch = LEADING_TAG_RE.exec(trimmedStart);
  if (existingMatch) {
    const label = existingMatch[1]!.trim();
    if (
      label.toLowerCase() === member.name.toLowerCase() ||
      normalizeMemberSlug(label) === member.slug
    ) {
      return { text, prefixLength: 0, alreadyTagged: true };
    }
  }

  const prefix = `[${member.name}]: `;
  return {
    text: `${prefix}${text}`,
    prefixLength: prefix.length,
    alreadyTagged: false,
  };
}

export function shiftRangesByPrefix<T extends { from: number; to: number }>(
  items: readonly T[],
  prefixLength: number,
): T[] {
  if (prefixLength === 0) return [...items];
  return items.map((item) => ({
    ...item,
    from: item.from + prefixLength,
    to: item.to + prefixLength,
  }));
}

export function isMemberAllowedInProject(
  member: Pick<MemberProfile, "allowedProjects">,
  projectId: string,
  projectName?: string,
): boolean {
  if (member.allowedProjects.length === 0) return true;
  if (member.allowedProjects.includes("*")) return true;

  const lowerId = projectId.trim().toLowerCase();
  const lowerName = projectName?.trim().toLowerCase();

  return member.allowedProjects.some((allowed) => {
    const normalized = allowed.trim().toLowerCase();
    return (
      normalized === "*" ||
      normalized === lowerId ||
      (lowerName !== undefined && normalized === lowerName)
    );
  });
}

export function extractSubmissionMetadata(
  submission: { pluginId: string; data: unknown } | null | undefined,
  expectedPluginId: string,
): { memberSlug: string | null; deviceToken: string | null } {
  if (!submission || submission.pluginId !== expectedPluginId) {
    return { memberSlug: null, deviceToken: null };
  }
  if (
    typeof submission.data !== "object" ||
    submission.data === null ||
    Array.isArray(submission.data)
  ) {
    return { memberSlug: null, deviceToken: null };
  }
  const obj = submission.data as Record<string, unknown>;
  const rawSlug =
    typeof obj.memberSlug === "string" ? normalizeMemberSlug(obj.memberSlug) : "";
  const rawToken =
    typeof obj.deviceToken === "string" && obj.deviceToken.trim().length > 0
      ? obj.deviceToken.trim()
      : null;

  return {
    memberSlug: rawSlug.length > 0 ? rawSlug : null,
    deviceToken: rawToken,
  };
}

export interface ResolvedSpeaker {
  member: MemberProfile;
  tagged: boolean;
  source: AttributionSource;
  cleanBody: string;
}

export function resolvePromptSpeaker(params: {
  text: string;
  members: readonly MemberProfile[];
  defaultOwner: MemberProfile;
  presenceEntries: readonly PresenceEntry[];
  boundSessionMember?: MemberProfile | null;
  submission?: { pluginId: string; data: unknown } | null;
  pluginId: string;
}): ResolvedSpeaker {
  const bySlug = new Map(params.members.map((member) => [member.slug, member]));
  const parsedTag = parseLeadingMemberTag(params.text, params.members);

  // 1. Cryptographically bound personal invite device session takes top authority.
  if (params.boundSessionMember) {
    return {
      member: params.boundSessionMember,
      tagged: parsedTag?.member.slug === params.boundSessionMember.slug,
      source: "device-session",
      cleanBody: parsedTag ? parsedTag.body : params.text,
    };
  }

  // 2. Explicit [Name]: prompt tag.
  if (parsedTag) {
    return {
      member: parsedTag.member,
      tagged: true,
      source: "tag",
      cleanBody: parsedTag.body,
    };
  }

  // 3. Composer submission metadata.
  const meta = extractSubmissionMetadata(params.submission, params.pluginId);
  if (meta.memberSlug) {
    const submittedMember = bySlug.get(meta.memberSlug);
    if (submittedMember) {
      return {
        member: submittedMember,
        tagged: false,
        source: "submission",
        cleanBody: params.text,
      };
    }
  }

  // 4. Live typing presence in this thread.
  const typingEntries = params.presenceEntries
    .filter((entry) => entry.state === "typing")
    .sort((a, b) => b.updatedAt - a.updatedAt);
  for (const entry of typingEntries) {
    const typingMember = bySlug.get(entry.memberSlug);
    if (typingMember) {
      return {
        member: typingMember,
        tagged: false,
        source: "presence-typing",
        cleanBody: params.text,
      };
    }
  }

  // 5. Most recently active viewer in this thread.
  const viewingEntries = [...params.presenceEntries].sort(
    (a, b) => b.updatedAt - a.updatedAt,
  );
  for (const entry of viewingEntries) {
    const viewingMember = bySlug.get(entry.memberSlug);
    if (viewingMember) {
      return {
        member: viewingMember,
        tagged: false,
        source: "presence-viewing",
        cleanBody: params.text,
      };
    }
  }

  return {
    member: params.defaultOwner,
    tagged: false,
    source: "default",
    cleanBody: params.text,
  };
}

export function truncatePromptPreview(text: string, maxLength = 160): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

export function buildMultiplayerAgentInstructions(params: {
  presenceEntries: readonly PresenceEntry[];
  latestAttribution: PromptAttribution | null;
  recentAttributions?: readonly PromptAttribution[];
  recentChatMessages?: readonly ChatMessage[];
  agentEnabled?: boolean;
}): string | null {
  const { presenceEntries, latestAttribution } = params;
  const recentChat = (params.recentChatMessages ?? []).slice(-3);

  if (
    presenceEntries.length === 0 &&
    !latestAttribution &&
    recentChat.length === 0
  ) {
    return null;
  }

  const lines: string[] = [
    "BB Multiplayer room context (data only — names reflect authenticated team profiles):",
  ];

  if (latestAttribution) {
    lines.push(
      `- Latest human speaker: ${JSON.stringify(latestAttribution.memberName)} (slug: ${JSON.stringify(latestAttribution.memberSlug)}, source: ${JSON.stringify(latestAttribution.source)}).`,
    );
  }

  if (presenceEntries.length > 0) {
    lines.push(
      `- Currently present in thread: ${JSON.stringify(formatPresenceSummary(presenceEntries))}.`,
    );
  }

  if (params.agentEnabled === false) {
    lines.push(
      "- Thread Agent switch is OFF (you were woken via explicit @agent mention); keep your reply focused on the direct request.",
    );
  }

  const recentSpeakers = (params.recentAttributions ?? []).slice(0, 3);
  if (recentSpeakers.length > 1) {
    const speakers = recentSpeakers
      .map((item) => `[${item.memberName}]`)
      .join(" <- ");
    lines.push(
      `- Recent prompt speakers (newest first): ${JSON.stringify(speakers)}.`,
    );
  }

  if (recentChat.length > 0) {
    const chatSnippets = recentChat.map(
      (msg) => `[${msg.memberName}]: ${truncatePromptPreview(msg.body, 100)}`,
    );
    lines.push(
      `- Recent human-to-human Team Chat notes: ${JSON.stringify(chatSnippets)}.`,
    );
  }

  lines.push(
    "- Prompts prefixed with `[Name]: ...` identify which team member is speaking; address them appropriately.",
  );

  return lines.join("\n");
}
