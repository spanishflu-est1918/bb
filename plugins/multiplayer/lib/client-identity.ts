import { useEffect, useState } from "react";
import { experimental_useRpcQuery } from "@get-bb/plugin-sdk/app";
import {
  DEFAULT_MEMBERS,
  rpcContract,
  type MemberProfile,
} from "./contract.js";

const DEFAULT_OWNER_MEMBER: MemberProfile = {
  slug: DEFAULT_MEMBERS[0]!.slug,
  name: DEFAULT_MEMBERS[0]!.name,
  color: DEFAULT_MEMBERS[0]!.color,
  role: DEFAULT_MEMBERS[0]!.role,
  allowedProjects: [...DEFAULT_MEMBERS[0]!.allowedProjects],
  createdAt: 0,
  updatedAt: 0,
};

type TokenListener = (token: string | null) => void;
const tokenListenersByKey = new Map<string, Set<TokenListener>>();

let latestMountedPluginId = "multiplayer";
let latestResolvedIdentity: {
  member: MemberProfile;
  bound: boolean;
  deviceToken: string | null;
} = {
  member: DEFAULT_OWNER_MEMBER,
  bound: false,
  deviceToken: null,
};

export function getDeviceTokenStorageKey(pluginId: string): string {
  return `bb-plugin:${pluginId}:device-token`;
}

export function getActivePluginId(): string {
  return latestMountedPluginId;
}

export function getCachedBoundIdentity(): {
  member: MemberProfile;
  bound: boolean;
  deviceToken: string | null;
} {
  return latestResolvedIdentity;
}

export function readStoredDeviceToken(pluginId: string): string | null {
  const key = getDeviceTokenStorageKey(pluginId);
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    const raw = window.localStorage.getItem(key);
    const trimmed = raw?.trim();
    return trimmed && trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

export function writeStoredDeviceToken(
  pluginId: string,
  token: string | null,
): void {
  const key = getDeviceTokenStorageKey(pluginId);
  const normalized = token?.trim() || null;
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      if (normalized) {
        window.localStorage.setItem(key, normalized);
      } else {
        window.localStorage.removeItem(key);
      }
    }
  } catch {
    // Ignore restricted storage environments.
  }

  const set = tokenListenersByKey.get(key);
  if (set) {
    for (const listener of set) {
      listener(normalized);
    }
  }
}

interface HttpSessionBootstrap {
  bound?: boolean;
  deviceToken?: string | null;
}

export function useBoundIdentity(pluginId: string): {
  deviceToken: string | null;
  member: MemberProfile;
  bound: boolean;
  sessionId: string | null;
  isLoading: boolean;
} {
  const storageKey = getDeviceTokenStorageKey(pluginId);
  const [deviceToken, setDeviceToken] = useState<string | null>(() =>
    readStoredDeviceToken(pluginId),
  );

  useEffect(() => {
    latestMountedPluginId = pluginId;
    setDeviceToken(readStoredDeviceToken(pluginId));

    let set = tokenListenersByKey.get(storageKey);
    if (!set) {
      set = new Set<TokenListener>();
      tokenListenersByKey.set(storageKey, set);
    }
    const onLocal: TokenListener = (next) => setDeviceToken(next);
    set.add(onLocal);

    const onStorage = (event: StorageEvent) => {
      if (event.key !== storageKey) return;
      setDeviceToken(readStoredDeviceToken(pluginId));
    };

    if (typeof window !== "undefined") {
      window.addEventListener("storage", onStorage);
    }

    return () => {
      set?.delete(onLocal);
      if (set && set.size === 0) {
        tokenListenersByKey.delete(storageKey);
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("storage", onStorage);
      }
    };
  }, [pluginId, storageKey]);

  // If localStorage is empty (e.g. fresh tab with HttpOnly cookie from /join),
  // bootstrap the bound session token from the plugin's /session HTTP route.
  useEffect(() => {
    if (deviceToken) return;
    if (typeof window === "undefined" || typeof fetch !== "function") return;
    if (
      !window.location?.protocol ||
      (window.location.protocol !== "http:" &&
        window.location.protocol !== "https:")
    ) {
      return;
    }

    let cancelled = false;
    void fetch(`/api/v1/plugins/${encodeURIComponent(pluginId)}/http/session`, {
      credentials: "include",
    })
      .then((res) => (res.ok ? (res.json() as Promise<HttpSessionBootstrap>) : null))
      .then((data) => {
        if (cancelled || !data?.bound || !data.deviceToken) return;
        writeStoredDeviceToken(pluginId, data.deviceToken);
      })
      .catch(() => {
        // Ignore offline/test environments without HTTP server.
      });

    return () => {
      cancelled = true;
    };
  }, [pluginId, deviceToken]);

  const whoamiQuery = experimental_useRpcQuery({
    contract: rpcContract,
    method: "whoami",
    input: { deviceToken },
  });

  const member = whoamiQuery.data?.member ?? DEFAULT_OWNER_MEMBER;
  const bound = whoamiQuery.data?.bound ?? false;
  const sessionId = whoamiQuery.data?.sessionId ?? null;

  useEffect(() => {
    latestResolvedIdentity = {
      member,
      bound,
      deviceToken,
    };
  }, [member, bound, deviceToken]);

  return {
    deviceToken,
    member,
    bound,
    sessionId,
    isLoading: whoamiQuery.isLoading,
  };
}
