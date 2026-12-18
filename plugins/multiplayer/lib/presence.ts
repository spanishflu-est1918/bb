import {
  DEFAULT_PRESENCE_TTL_MS,
  type ActiveThreadPresence,
  type MemberProfile,
  type PresenceEntry,
  type PresenceState,
} from "./contract.js";

function sortEntries(entries: PresenceEntry[]): PresenceEntry[] {
  return [...entries].sort((a, b) => {
    if (a.role !== b.role) {
      return a.role === "owner" ? -1 : 1;
    }
    const nameDiff = a.memberName.localeCompare(b.memberName, undefined, {
      sensitivity: "base",
    });
    if (nameDiff !== 0) return nameDiff;
    return a.memberSlug.localeCompare(b.memberSlug);
  });
}

export interface PresenceTrackerOptions {
  ttlMs?: number;
  now?: () => number;
}

export class PresenceTracker {
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly byThread = new Map<string, Map<string, PresenceEntry>>();

  constructor(options: PresenceTrackerOptions = {}) {
    this.ttlMs = options.ttlMs ?? DEFAULT_PRESENCE_TTL_MS;
    this.now = options.now ?? (() => Date.now());
  }

  getTtlMs(): number {
    return this.ttlMs;
  }

  heartbeat(params: {
    threadId: string;
    member: Pick<MemberProfile, "slug" | "name" | "color" | "role">;
    state: PresenceState;
    projectId?: string | null;
  }): { entries: PresenceEntry[]; changed: boolean; expiresAt: number } {
    const now = this.now();
    this.pruneExpiredAt(now);

    let threadMap = this.byThread.get(params.threadId);
    if (!threadMap) {
      threadMap = new Map<string, PresenceEntry>();
      this.byThread.set(params.threadId, threadMap);
    }

    const existing = threadMap.get(params.member.slug);
    const projectId =
      params.projectId !== undefined
        ? params.projectId
        : (existing?.projectId ?? null);
    const expiresAt = now + this.ttlMs;

    const next: PresenceEntry = {
      threadId: params.threadId,
      memberSlug: params.member.slug,
      memberName: params.member.name,
      color: params.member.color,
      role: params.member.role,
      state: params.state,
      projectId,
      updatedAt: now,
      expiresAt,
    };

    const changed =
      !existing ||
      existing.state !== next.state ||
      existing.memberName !== next.memberName ||
      existing.color !== next.color ||
      existing.role !== next.role ||
      existing.projectId !== next.projectId;

    threadMap.set(params.member.slug, next);

    return {
      entries: sortEntries(Array.from(threadMap.values())),
      changed,
      expiresAt,
    };
  }

  leave(params: {
    threadId: string;
    memberSlug: string;
  }): { removed: boolean; entries: PresenceEntry[] } {
    const now = this.now();
    this.pruneExpiredAt(now);

    const threadMap = this.byThread.get(params.threadId);
    if (!threadMap) {
      return { removed: false, entries: [] };
    }

    const removed = threadMap.delete(params.memberSlug);
    if (threadMap.size === 0) {
      this.byThread.delete(params.threadId);
      return { removed, entries: [] };
    }

    return {
      removed,
      entries: sortEntries(Array.from(threadMap.values())),
    };
  }

  clearThread(threadId: string): boolean {
    return this.byThread.delete(threadId);
  }

  syncMemberProfile(
    member: Pick<MemberProfile, "slug" | "name" | "color" | "role">,
  ): string[] {
    const affectedThreads: string[] = [];
    for (const [threadId, threadMap] of this.byThread.entries()) {
      const existing = threadMap.get(member.slug);
      if (!existing) continue;
      if (
        existing.memberName !== member.name ||
        existing.color !== member.color ||
        existing.role !== member.role
      ) {
        threadMap.set(member.slug, {
          ...existing,
          memberName: member.name,
          color: member.color,
          role: member.role,
        });
        affectedThreads.push(threadId);
      }
    }
    return affectedThreads;
  }

  pruneExpired(): string[] {
    return this.pruneExpiredAt(this.now());
  }

  private pruneExpiredAt(now: number): string[] {
    const expiredThreads: string[] = [];
    for (const [threadId, threadMap] of this.byThread.entries()) {
      let threadChanged = false;
      for (const [slug, entry] of threadMap.entries()) {
        if (entry.expiresAt <= now) {
          threadMap.delete(slug);
          threadChanged = true;
        }
      }
      if (threadMap.size === 0) {
        this.byThread.delete(threadId);
      }
      if (threadChanged) {
        expiredThreads.push(threadId);
      }
    }
    return expiredThreads;
  }

  getThreadPresence(threadId: string): PresenceEntry[] {
    this.pruneExpiredAt(this.now());
    const threadMap = this.byThread.get(threadId);
    if (!threadMap || threadMap.size === 0) return [];
    return sortEntries(Array.from(threadMap.values()));
  }

  getManyThreadsPresence(
    threadIds: readonly string[],
  ): Record<string, PresenceEntry[]> {
    this.pruneExpiredAt(this.now());
    const result: Record<string, PresenceEntry[]> = {};
    const unique = Array.from(new Set(threadIds));
    for (const threadId of unique) {
      const threadMap = this.byThread.get(threadId);
      result[threadId] =
        threadMap && threadMap.size > 0
          ? sortEntries(Array.from(threadMap.values()))
          : [];
    }
    return result;
  }

  listActiveThreads(
    isAgentEnabled: (threadId: string) => boolean = () => true,
  ): ActiveThreadPresence[] {
    this.pruneExpiredAt(this.now());
    const active: ActiveThreadPresence[] = [];
    for (const [threadId, threadMap] of this.byThread.entries()) {
      if (threadMap.size === 0) continue;
      const entries = sortEntries(Array.from(threadMap.values()));
      const projectId =
        entries.find((entry) => entry.projectId !== null)?.projectId ?? null;
      active.push({
        threadId,
        projectId,
        agentEnabled: isAgentEnabled(threadId),
        entries,
      });
    }
    active.sort((a, b) => {
      const latestA = Math.max(...a.entries.map((entry) => entry.updatedAt));
      const latestB = Math.max(...b.entries.map((entry) => entry.updatedAt));
      return latestB - latestA;
    });
    return active;
  }

  listOnlineMemberSlugs(): string[] {
    this.pruneExpiredAt(this.now());
    const slugs = new Set<string>();
    for (const threadMap of this.byThread.values()) {
      for (const slug of threadMap.keys()) {
        slugs.add(slug);
      }
    }
    return Array.from(slugs).sort();
  }
}
