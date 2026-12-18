import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import {
  DEFAULT_INVITE_TTL_HOURS,
  DEFAULT_MEMBERS,
  extractMentions,
  isValidHexColor,
  normalizeMemberSlug,
  pickMemberColor,
  type AttributionSource,
  type ChatMessage,
  type ChatMessageOrigin,
  type DeviceSessionInfo,
  type MemberProfile,
  type MemberRole,
  type PromptAttribution,
} from "./contract.js";

type SqliteDb = ReturnType<BbPluginApi["storage"]["database"]>;

interface MemberRow {
  slug: string;
  name: string;
  color: string;
  role: string;
  allowed_projects: string;
  created_at: number;
  updated_at: number;
}

interface AttributionRow {
  id: string;
  thread_id: string;
  project_id: string;
  member_slug: string;
  member_name: string;
  color: string;
  prompt_preview: string;
  tagged: number;
  source: string;
  created_at: number;
}

interface InviteRow {
  id: string;
  token_hash: string;
  member_slug: string;
  created_at: number;
  expires_at: number;
  consumed_at: number | null;
  session_id: string | null;
}

interface DeviceSessionRow {
  id: string;
  token_hash: string;
  member_slug: string;
  label: string;
  created_at: number;
  last_seen_at: number;
  revoked_at: number | null;
}

interface ThreadSettingsRow {
  thread_id: string;
  agent_enabled: number;
  updated_by: string | null;
  updated_at: number;
}

interface ChatMessageRow {
  id: string;
  thread_id: string;
  member_slug: string;
  member_name: string;
  color: string;
  body: string;
  mentions: string;
  origin: string;
  created_at: number;
}

export function hashSecretToken(rawToken: string): string {
  return createHash("sha256").update(rawToken.trim()).digest("hex");
}

function generateSecretToken(): string {
  return randomBytes(32).toString("base64url");
}

function parseJsonStringArray(raw: string, fallback: string[]): string[] {
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .map((item) => item.trim());
    }
  } catch {
    // Fallback if stored JSON is malformed.
  }
  return fallback;
}

function rowToMember(row: MemberRow): MemberProfile {
  const allowed = parseJsonStringArray(row.allowed_projects, ["*"]);
  return {
    slug: row.slug,
    name: row.name,
    color: row.color,
    role: row.role === "owner" ? "owner" : "member",
    allowedProjects: allowed.length > 0 ? allowed : ["*"],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToAttribution(row: AttributionRow): PromptAttribution {
  const source: AttributionSource =
    row.source === "device-session" ||
    row.source === "tag" ||
    row.source === "submission" ||
    row.source === "presence-typing" ||
    row.source === "presence-viewing"
      ? row.source
      : "default";

  return {
    id: row.id,
    threadId: row.thread_id,
    projectId: row.project_id,
    memberSlug: row.member_slug,
    memberName: row.member_name,
    color: row.color,
    promptPreview: row.prompt_preview,
    tagged: row.tagged === 1,
    source,
    createdAt: row.created_at,
  };
}

function rowToDeviceSession(row: DeviceSessionRow): DeviceSessionInfo {
  return {
    id: row.id,
    memberSlug: row.member_slug,
    label: row.label,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    revokedAt: row.revoked_at,
  };
}

function rowToChatMessage(row: ChatMessageRow): ChatMessage {
  return {
    id: row.id,
    threadId: row.thread_id,
    memberSlug: row.member_slug,
    memberName: row.member_name,
    color: row.color,
    body: row.body,
    mentions: parseJsonStringArray(row.mentions, []),
    origin: row.origin === "composer-agent-off" ? "composer-agent-off" : "chat",
    createdAt: row.created_at,
  };
}

export interface IssuedInvite {
  id: string;
  member: MemberProfile;
  token: string;
  createdAt: number;
  expiresAt: number;
}

export interface RedeemedInviteResult {
  sessionId: string;
  deviceToken: string;
  member: MemberProfile;
  createdAt: number;
}

export class MultiplayerStore {
  private readonly db: SqliteDb;

  constructor(
    storage: BbPluginApi["storage"],
    now: () => number = () => Date.now(),
  ) {
    this.db = storage.database();
    storage.migrate(this.db, [
      `CREATE TABLE IF NOT EXISTS multiplayer_members (
        slug TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        color TEXT NOT NULL,
        role TEXT NOT NULL,
        allowed_projects TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS multiplayer_prompt_attributions (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        member_slug TEXT NOT NULL,
        member_name TEXT NOT NULL,
        color TEXT NOT NULL,
        prompt_preview TEXT NOT NULL,
        tagged INTEGER NOT NULL,
        source TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_mp_attributions_thread_created
        ON multiplayer_prompt_attributions (thread_id, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_mp_attributions_created
        ON multiplayer_prompt_attributions (created_at DESC)`,
      `CREATE TABLE IF NOT EXISTS multiplayer_invites (
        id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL UNIQUE,
        member_slug TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        consumed_at INTEGER,
        session_id TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS multiplayer_device_sessions (
        id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL UNIQUE,
        member_slug TEXT NOT NULL,
        label TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL,
        revoked_at INTEGER
      )`,
      `CREATE TABLE IF NOT EXISTS multiplayer_thread_settings (
        thread_id TEXT PRIMARY KEY,
        agent_enabled INTEGER NOT NULL DEFAULT 1,
        updated_by TEXT,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS multiplayer_chat_messages (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        member_slug TEXT NOT NULL,
        member_name TEXT NOT NULL,
        color TEXT NOT NULL,
        body TEXT NOT NULL,
        mentions TEXT NOT NULL,
        origin TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_mp_chat_thread_created
        ON multiplayer_chat_messages (thread_id, created_at ASC)`,
    ]);

    this.seedDefaultMembers(now());
  }

  private seedDefaultMembers(timestamp: number): void {
    const insert = this.db.prepare(
      `INSERT OR IGNORE INTO multiplayer_members (
        slug, name, color, role, allowed_projects, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );

    for (const member of DEFAULT_MEMBERS) {
      insert.run(
        member.slug,
        member.name,
        member.color,
        member.role,
        JSON.stringify(member.allowedProjects),
        timestamp,
        timestamp,
      );
    }
  }

  listMembers(): MemberProfile[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM multiplayer_members
         ORDER BY CASE WHEN role = 'owner' THEN 0 ELSE 1 END,
                  created_at ASC,
                  name COLLATE NOCASE ASC`,
      )
      .all() as MemberRow[];
    return rows.map(rowToMember);
  }

  getMember(slug: string): MemberProfile | null {
    const normalized = normalizeMemberSlug(slug);
    if (!normalized) return null;
    const row = this.db
      .prepare("SELECT * FROM multiplayer_members WHERE slug = ?")
      .get(normalized) as MemberRow | undefined;
    return row ? rowToMember(row) : null;
  }

  getDefaultOwner(): MemberProfile {
    const gorka = this.getMember("gorka");
    if (gorka) return gorka;
    const all = this.listMembers();
    const owner = all.find((member) => member.role === "owner") ?? all[0];
    if (owner) return owner;

    const now = Date.now();
    this.seedDefaultMembers(now);
    return this.getMember("gorka")!;
  }

  upsertMember(params: {
    slug: string;
    name: string;
    color?: string;
    role?: MemberRole;
    allowedProjects?: readonly string[];
    now?: number;
  }): MemberProfile {
    const slug = normalizeMemberSlug(params.slug);
    if (!slug) {
      throw new Error("Member slug must contain at least one letter or digit.");
    }
    const name = params.name.trim();
    if (!name) {
      throw new Error("Member name must not be empty.");
    }

    const existing = this.getMember(slug);
    const now = params.now ?? Date.now();
    const createdAt = existing?.createdAt ?? now;
    const role: MemberRole = params.role ?? existing?.role ?? "member";

    let color: string;
    if (params.color !== undefined) {
      const trimmedColor = params.color.trim();
      if (!isValidHexColor(trimmedColor)) {
        throw new Error(
          `Invalid hex color "${params.color}". Expected #RRGGBB (e.g. #10b981).`,
        );
      }
      color = trimmedColor.toLowerCase();
    } else {
      color = existing?.color ?? pickMemberColor(slug);
    }

    const rawProjects =
      params.allowedProjects ?? existing?.allowedProjects ?? ["*"];
    const allowedProjects = Array.from(
      new Set(
        rawProjects
          .map((item) => item.trim())
          .filter((item) => item.length > 0),
      ),
    );
    const finalProjects = allowedProjects.length > 0 ? allowedProjects : ["*"];

    this.db
      .prepare(
        `INSERT INTO multiplayer_members (
          slug, name, color, role, allowed_projects, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(slug) DO UPDATE SET
          name = excluded.name,
          color = excluded.color,
          role = excluded.role,
          allowed_projects = excluded.allowed_projects,
          updated_at = excluded.updated_at`,
      )
      .run(
        slug,
        name,
        color,
        role,
        JSON.stringify(finalProjects),
        createdAt,
        now,
      );

    return {
      slug,
      name,
      color,
      role,
      allowedProjects: finalProjects,
      createdAt,
      updatedAt: now,
    };
  }

  // --- Personal One-Time Invites & Bound Device Sessions ---

  createInvite(params: {
    memberSlug: string;
    ttlHours?: number;
    now?: number;
  }): IssuedInvite {
    const member = this.getMember(params.memberSlug);
    if (!member) {
      throw new Error(`Unknown multiplayer member "${params.memberSlug}".`);
    }

    const now = params.now ?? Date.now();
    const ttlHours = Math.max(
      1,
      Math.min(params.ttlHours ?? DEFAULT_INVITE_TTL_HOURS, 720),
    );
    const expiresAt = now + ttlHours * 3_600_000;
    const id = `inv_${randomUUID()}`;
    const token = generateSecretToken();
    const tokenHash = hashSecretToken(token);

    this.db
      .prepare(
        `INSERT INTO multiplayer_invites (
          id, token_hash, member_slug, created_at, expires_at, consumed_at, session_id
        ) VALUES (?, ?, ?, ?, ?, NULL, NULL)`,
      )
      .run(id, tokenHash, member.slug, now, expiresAt);

    return { id, member, token, createdAt: now, expiresAt };
  }

  redeemInvite(params: {
    token: string;
    deviceLabel?: string;
    now?: number;
  }):
    | { ok: true; value: RedeemedInviteResult }
    | { ok: false; reason: "invalid" | "used" | "expired" | "unknown_member" } {
    const raw = params.token.trim();
    if (!raw) return { ok: false, reason: "invalid" };

    const now = params.now ?? Date.now();
    const tokenHash = hashSecretToken(raw);
    const invite = this.db
      .prepare("SELECT * FROM multiplayer_invites WHERE token_hash = ?")
      .get(tokenHash) as InviteRow | undefined;

    if (!invite) return { ok: false, reason: "invalid" };
    if (invite.consumed_at !== null) return { ok: false, reason: "used" };
    if (invite.expires_at <= now) return { ok: false, reason: "expired" };

    const member = this.getMember(invite.member_slug);
    if (!member) return { ok: false, reason: "unknown_member" };

    const sessionId = `dev_${randomUUID()}`;
    const deviceToken = generateSecretToken();
    const deviceTokenHash = hashSecretToken(deviceToken);
    const label = (params.deviceLabel?.trim() || "Browser").slice(0, 120);

    const claim = this.db
      .prepare(
        `UPDATE multiplayer_invites
         SET consumed_at = ?, session_id = ?
         WHERE id = ? AND consumed_at IS NULL`,
      )
      .run(now, sessionId, invite.id);

    if (claim.changes === 0) {
      return { ok: false, reason: "used" };
    }

    this.db
      .prepare(
        `INSERT INTO multiplayer_device_sessions (
          id, token_hash, member_slug, label, created_at, last_seen_at, revoked_at
        ) VALUES (?, ?, ?, ?, ?, ?, NULL)`,
      )
      .run(sessionId, deviceTokenHash, member.slug, label, now, now);

    return {
      ok: true,
      value: {
        sessionId,
        deviceToken,
        member,
        createdAt: now,
      },
    };
  }

  resolveDeviceSession(
    rawDeviceToken: string | null | undefined,
    now: number = Date.now(),
  ): { session: DeviceSessionInfo; member: MemberProfile } | null {
    if (!rawDeviceToken || rawDeviceToken.trim().length === 0) return null;

    const tokenHash = hashSecretToken(rawDeviceToken);
    const row = this.db
      .prepare(
        `SELECT * FROM multiplayer_device_sessions
         WHERE token_hash = ? AND revoked_at IS NULL`,
      )
      .get(tokenHash) as DeviceSessionRow | undefined;

    if (!row) return null;

    const member = this.getMember(row.member_slug);
    if (!member) return null;

    this.db
      .prepare(
        "UPDATE multiplayer_device_sessions SET last_seen_at = ? WHERE id = ?",
      )
      .run(now, row.id);

    return {
      session: {
        ...rowToDeviceSession(row),
        lastSeenAt: now,
      },
      member,
    };
  }

  listDeviceSessions(includeRevoked = false): DeviceSessionInfo[] {
    const rows = this.db
      .prepare(
        includeRevoked
          ? "SELECT * FROM multiplayer_device_sessions ORDER BY created_at DESC"
          : "SELECT * FROM multiplayer_device_sessions WHERE revoked_at IS NULL ORDER BY last_seen_at DESC",
      )
      .all() as DeviceSessionRow[];
    return rows.map(rowToDeviceSession);
  }

  revokeDeviceSession(sessionId: string, now: number = Date.now()): boolean {
    const info = this.db
      .prepare(
        "UPDATE multiplayer_device_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL",
      )
      .run(now, sessionId);
    return info.changes > 0;
  }

  countActiveDeviceSessions(): number {
    const row = this.db
      .prepare(
        "SELECT COUNT(*) AS count FROM multiplayer_device_sessions WHERE revoked_at IS NULL",
      )
      .get() as { count: number } | undefined;
    return row?.count ?? 0;
  }

  countPendingInvites(now: number = Date.now()): number {
    const row = this.db
      .prepare(
        "SELECT COUNT(*) AS count FROM multiplayer_invites WHERE consumed_at IS NULL AND expires_at > ?",
      )
      .get(now) as { count: number } | undefined;
    return row?.count ?? 0;
  }

  // --- Per-Thread Agent ON / OFF Settings ---

  isAgentEnabled(threadId: string): boolean {
    const row = this.db
      .prepare(
        "SELECT agent_enabled FROM multiplayer_thread_settings WHERE thread_id = ?",
      )
      .get(threadId) as Pick<ThreadSettingsRow, "agent_enabled"> | undefined;
    if (!row) return true;
    return row.agent_enabled !== 0;
  }

  setAgentEnabled(params: {
    threadId: string;
    enabled: boolean;
    updatedBy: string;
    now?: number;
  }): { threadId: string; agentEnabled: boolean; updatedBy: string; updatedAt: number } {
    const updatedAt = params.now ?? Date.now();
    this.db
      .prepare(
        `INSERT INTO multiplayer_thread_settings (
          thread_id, agent_enabled, updated_by, updated_at
        ) VALUES (?, ?, ?, ?)
        ON CONFLICT(thread_id) DO UPDATE SET
          agent_enabled = excluded.agent_enabled,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at`,
      )
      .run(
        params.threadId,
        params.enabled ? 1 : 0,
        params.updatedBy,
        updatedAt,
      );

    return {
      threadId: params.threadId,
      agentEnabled: params.enabled,
      updatedBy: params.updatedBy,
      updatedAt,
    };
  }

  // --- Human-to-Human Team Chat Messages ---

  addChatMessage(params: {
    id?: string;
    threadId: string;
    member: Pick<MemberProfile, "slug" | "name" | "color">;
    body: string;
    origin?: ChatMessageOrigin;
    now?: number;
  }): ChatMessage {
    const id = params.id ?? `chat_${randomUUID()}`;
    const body = params.body.trim();
    const mentions = extractMentions(body);
    const origin: ChatMessageOrigin = params.origin ?? "chat";
    const createdAt = params.now ?? Date.now();

    this.db
      .prepare(
        `INSERT OR IGNORE INTO multiplayer_chat_messages (
          id, thread_id, member_slug, member_name, color,
          body, mentions, origin, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        params.threadId,
        params.member.slug,
        params.member.name,
        params.member.color,
        body,
        JSON.stringify(mentions),
        origin,
        createdAt,
      );

    const stored = this.db
      .prepare("SELECT * FROM multiplayer_chat_messages WHERE id = ?")
      .get(id) as ChatMessageRow | undefined;

    if (stored) return rowToChatMessage(stored);

    return {
      id,
      threadId: params.threadId,
      memberSlug: params.member.slug,
      memberName: params.member.name,
      color: params.member.color,
      body,
      mentions,
      origin,
      createdAt,
    };
  }

  listChatMessages(threadId: string, limit = 100): ChatMessage[] {
    const bounded = Math.max(1, Math.min(limit, 200));
    // Fetch newest N then return oldest-first for natural chat chronology.
    const rows = this.db
      .prepare(
        `SELECT * FROM (
          SELECT rowid AS _rowid, * FROM multiplayer_chat_messages
          WHERE thread_id = ?
          ORDER BY created_at DESC, rowid DESC
          LIMIT ?
        ) ORDER BY created_at ASC, _rowid ASC`,
      )
      .all(threadId, bounded) as ChatMessageRow[];
    return rows.map(rowToChatMessage);
  }

  countChatMessages(threadId?: string): number {
    const row = (
      threadId
        ? this.db
            .prepare(
              "SELECT COUNT(*) AS count FROM multiplayer_chat_messages WHERE thread_id = ?",
            )
            .get(threadId)
        : this.db
            .prepare("SELECT COUNT(*) AS count FROM multiplayer_chat_messages")
            .get()
    ) as { count: number } | undefined;
    return row?.count ?? 0;
  }

  // --- Prompt Attributions ---

  recordAttribution(params: {
    id?: string;
    threadId: string;
    projectId: string;
    member: Pick<MemberProfile, "slug" | "name" | "color">;
    promptPreview: string;
    tagged: boolean;
    source: AttributionSource;
    now?: number;
  }): PromptAttribution {
    const id = params.id ?? `attr_${randomUUID()}`;
    const createdAt = params.now ?? Date.now();

    this.db
      .prepare(
        `INSERT OR IGNORE INTO multiplayer_prompt_attributions (
          id, thread_id, project_id, member_slug, member_name, color,
          prompt_preview, tagged, source, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        params.threadId,
        params.projectId,
        params.member.slug,
        params.member.name,
        params.member.color,
        params.promptPreview,
        params.tagged ? 1 : 0,
        params.source,
        createdAt,
      );

    const stored = this.db
      .prepare("SELECT * FROM multiplayer_prompt_attributions WHERE id = ?")
      .get(id) as AttributionRow | undefined;

    if (stored) return rowToAttribution(stored);

    return {
      id,
      threadId: params.threadId,
      projectId: params.projectId,
      memberSlug: params.member.slug,
      memberName: params.member.name,
      color: params.member.color,
      promptPreview: params.promptPreview,
      tagged: params.tagged,
      source: params.source,
      createdAt,
    };
  }

  listAttributionsByThread(threadId: string, limit = 20): PromptAttribution[] {
    const boundedLimit = Math.max(1, Math.min(limit, 100));
    const rows = this.db
      .prepare(
        `SELECT * FROM multiplayer_prompt_attributions
         WHERE thread_id = ?
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?`,
      )
      .all(threadId, boundedLimit) as AttributionRow[];
    return rows.map(rowToAttribution);
  }

  listRecentAttributions(limit = 15): PromptAttribution[] {
    const boundedLimit = Math.max(1, Math.min(limit, 100));
    const rows = this.db
      .prepare(
        `SELECT * FROM multiplayer_prompt_attributions
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?`,
      )
      .all(boundedLimit) as AttributionRow[];
    return rows.map(rowToAttribution);
  }

  countAttributions(): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS count FROM multiplayer_prompt_attributions")
      .get() as { count: number } | undefined;
    return row?.count ?? 0;
  }
}
