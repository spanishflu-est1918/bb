import { describe, expect, it } from "vitest";
import {
  buildMultiplayerAgentInstructions,
  formatAttributedPrompt,
  isMemberAllowedInProject,
  parseLeadingMemberTag,
  resolvePromptSpeaker,
  shiftRangesByPrefix,
} from "../lib/attribution.js";
import {
  DEFAULT_MEMBERS,
  extractMentions,
  formatPresenceSummary,
  getMemberInitials,
  hasExplicitAgentWake,
  type MemberProfile,
  type PresenceEntry,
} from "../lib/contract.js";

const MEMBERS: MemberProfile[] = DEFAULT_MEMBERS.map((seed) => ({
  slug: seed.slug,
  name: seed.name,
  color: seed.color,
  role: seed.role,
  allowedProjects: [...seed.allowedProjects],
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
}));

const GORKA = MEMBERS[0]!;
const HANK = MEMBERS[1]!;
const SAMI = MEMBERS[2]!;

describe("multiplayer attribution, mentions, and formatting helpers", () => {
  it("extracts @mentions and detects explicit @agent wakes", () => {
    expect(extractMentions("hey @Hank and @sami, ask @agent to deploy")).toEqual([
      "hank",
      "sami",
      "agent",
    ]);
    expect(extractMentions("email hank@example.com should not match")).toEqual([]);

    expect(hasExplicitAgentWake("@agent fix the flaky test")).toBe(true);
    expect(hasExplicitAgentWake("please @AGENT summarize this")).toBe(true);
    expect(hasExplicitAgentWake("hey @hank let us wait on this")).toBe(false);
    expect(hasExplicitAgentWake("foo@agent.com is an email")).toBe(false);
  });

  it("parses leading [Name]: and [slug]: prompt tags", () => {
    const byName = parseLeadingMemberTag("[Hank]: ship the header bar", MEMBERS);
    expect(byName?.member.slug).toBe("hank");
    expect(byName?.body).toBe("ship the header bar");

    const bySlug = parseLeadingMemberTag(
      "  [sami]: check mobile layout\nline 2",
      MEMBERS,
    );
    expect(bySlug?.member.slug).toBe("sami");
    expect(bySlug?.body).toBe("check mobile layout\nline 2");

    expect(parseLeadingMemberTag("[Unknown]: hello", MEMBERS)).toBeNull();
    expect(parseLeadingMemberTag("plain prompt without tag", MEMBERS)).toBeNull();
  });

  it("formats attributed prompts idempotently and shifts mention ranges", () => {
    const first = formatAttributedPrompt(HANK, "look at @file.ts");
    expect(first.text).toBe("[Hank]: look at @file.ts");
    expect(first.prefixLength).toBe(8);
    expect(first.alreadyTagged).toBe(false);

    const shifted = shiftRangesByPrefix(
      [{ from: 8, to: 16, label: "@file.ts" }],
      first.prefixLength,
    );
    expect(shifted).toEqual([{ from: 16, to: 24, label: "@file.ts" }]);

    const second = formatAttributedPrompt(HANK, first.text);
    expect(second.text).toBe("[Hank]: look at @file.ts");
    expect(second.prefixLength).toBe(0);
    expect(second.alreadyTagged).toBe(true);
  });

  it("checks member project allowlists", () => {
    expect(isMemberAllowedInProject(GORKA, "proj_1", "Hive")).toBe(true);

    const restricted = { allowedProjects: ["proj_hive", "Cybertantra"] };
    expect(isMemberAllowedInProject(restricted, "proj_hive", "Hive")).toBe(true);
    expect(isMemberAllowedInProject(restricted, "proj_other", "cybertantra")).toBe(
      true,
    );
    expect(isMemberAllowedInProject(restricted, "proj_secret", "Secret")).toBe(
      false,
    );
  });

  it("prioritizes bound device session over tags, submission, typing, viewing, and default", () => {
    const typingSami: PresenceEntry = {
      threadId: "thr_1",
      memberSlug: "sami",
      memberName: "Sami",
      color: SAMI.color,
      role: "member",
      state: "typing",
      projectId: "proj_1",
      updatedAt: 200,
      expiresAt: 30_200,
    };
    const viewingGorka: PresenceEntry = {
      threadId: "thr_1",
      memberSlug: "gorka",
      memberName: "Gorka",
      color: GORKA.color,
      role: "owner",
      state: "viewing",
      projectId: "proj_1",
      updatedAt: 100,
      expiresAt: 30_100,
    };

    const fromBoundDevice = resolvePromptSpeaker({
      text: "[Gorka]: trying to spoof",
      members: MEMBERS,
      defaultOwner: GORKA,
      presenceEntries: [viewingGorka, typingSami],
      boundSessionMember: HANK,
      pluginId: "multiplayer",
    });
    expect(fromBoundDevice.member.slug).toBe("hank");
    expect(fromBoundDevice.source).toBe("device-session");
    expect(fromBoundDevice.cleanBody).toBe("trying to spoof");

    const fromTag = resolvePromptSpeaker({
      text: "[Hank]: review the diff",
      members: MEMBERS,
      defaultOwner: GORKA,
      presenceEntries: [viewingGorka, typingSami],
      submission: { pluginId: "multiplayer", data: { memberSlug: "sami" } },
      pluginId: "multiplayer",
    });
    expect(fromTag.member.slug).toBe("hank");
    expect(fromTag.source).toBe("tag");
    expect(fromTag.tagged).toBe(true);

    const fromTyping = resolvePromptSpeaker({
      text: "typing this now",
      members: MEMBERS,
      defaultOwner: GORKA,
      presenceEntries: [viewingGorka, typingSami],
      pluginId: "multiplayer",
    });
    expect(fromTyping.member.slug).toBe("sami");
    expect(fromTyping.source).toBe("presence-typing");
  });

  it("formats presence summaries, initials, and agent instructions with Team Chat context", () => {
    expect(getMemberInitials("Gorka")).toBe("G");
    expect(getMemberInitials("Hank Moody")).toBe("HM");

    const entries: PresenceEntry[] = [
      {
        threadId: "thr_1",
        memberSlug: "gorka",
        memberName: "Gorka",
        color: GORKA.color,
        role: "owner",
        state: "viewing",
        projectId: "proj_1",
        updatedAt: 100,
        expiresAt: 30_100,
      },
      {
        threadId: "thr_1",
        memberSlug: "hank",
        memberName: "Hank",
        color: HANK.color,
        role: "member",
        state: "typing",
        projectId: "proj_1",
        updatedAt: 200,
        expiresAt: 30_200,
      },
    ];

    expect(formatPresenceSummary(entries)).toBe("Gorka · Hank (typing...)");

    expect(
      buildMultiplayerAgentInstructions({
        presenceEntries: [],
        latestAttribution: null,
      }),
    ).toBeNull();

    const instructions = buildMultiplayerAgentInstructions({
      presenceEntries: entries,
      latestAttribution: {
        id: "attr_1",
        threadId: "thr_1",
        projectId: "proj_1",
        memberSlug: "hank",
        memberName: "Hank",
        color: HANK.color,
        promptPreview: "fix header",
        tagged: true,
        source: "tag",
        createdAt: 200,
      },
      recentChatMessages: [
        {
          id: "chat_1",
          threadId: "thr_1",
          memberSlug: "sami",
          memberName: "Sami",
          color: SAMI.color,
          body: "let's use emerald for Hank",
          mentions: [],
          origin: "chat",
          createdAt: 150,
        },
      ],
      agentEnabled: false,
    });
    expect(instructions).toContain('"Hank"');
    expect(instructions).toContain('"Gorka · Hank (typing...)"');
    expect(instructions).toContain("Agent switch is OFF");
    expect(instructions).toContain("emerald for Hank");
  });
});
