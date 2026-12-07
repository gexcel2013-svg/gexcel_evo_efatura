import { useEffect, useRef } from "react";

export interface RecentLoginAccount {
  email: string;
  nome: string;
  empresa: string;
  role: string;
  last_used_at: string;
}

const BRIDGE_BASE = "http://127.0.0.1:8095";
const RECENT_LOGINS_LS_KEY = "evogex_recent_logins_v1";
const IDLE_TIMEOUT_LS_KEY = "evogex_idle_timeout_minutes_v1";
const IDLE_LOGOUT_SS_KEY = "evogex_idle_logout_reason_v1";
const ALLOWED_IDLE_MINUTES = new Set([15, 30, 60, 120]);
export const DEFAULT_IDLE_TIMEOUT_MINUTES = 30;

function normalizeIdleMinutes(raw: unknown): number {
  const num = Number(raw);
  return ALLOWED_IDLE_MINUTES.has(num) ? num : DEFAULT_IDLE_TIMEOUT_MINUTES;
}

function sanitizeAccount(raw: Partial<RecentLoginAccount> | null | undefined): RecentLoginAccount | null {
  if (!raw || typeof raw !== "object") return null;
  const email = String(raw.email || "").trim().slice(0, 160);
  if (!email) return null;
  return {
    email,
    nome: String(raw.nome || "").trim().slice(0, 120),
    empresa: String(raw.empresa || "").trim().slice(0, 140),
    role: String(raw.role || "").trim().slice(0, 40),
    last_used_at: String(raw.last_used_at || "").trim().slice(0, 40),
  };
}

function mergeAccounts(primary: RecentLoginAccount[], secondary: RecentLoginAccount[]): RecentLoginAccount[] {
  const map = new Map<string, RecentLoginAccount>();
  for (const list of [secondary, primary]) {
    for (const raw of list) {
      const item = sanitizeAccount(raw);
      if (!item) continue;
      const key = item.email.toLowerCase();
      const prev = map.get(key);
      if (!prev) {
        map.set(key, item);
      } else {
        const useCurrent = item.last_used_at >= prev.last_used_at;
        map.set(key, {
          email: useCurrent ? item.email : prev.email,
          nome: (useCurrent ? item.nome : prev.nome) || prev.nome || item.nome,
          empresa: (useCurrent ? item.empresa : prev.empresa) || prev.empresa || item.empresa,
          role: (useCurrent ? item.role : prev.role) || prev.role || item.role,
          last_used_at: useCurrent ? item.last_used_at : prev.last_used_at,
        });
      }
    }
  }
  return Array.from(map.values())
    .sort((a, b) => (b.last_used_at || "").localeCompare(a.last_used_at || ""))
    .slice(0, 30);
}

export function readLocalRecentLoginAccounts(): RecentLoginAccount[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(RECENT_LOGINS_LS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return mergeAccounts(parsed, []);
  } catch {
    return [];
  }
}

function writeLocalRecentLoginAccounts(accounts: RecentLoginAccount[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(RECENT_LOGINS_LS_KEY, JSON.stringify(accounts));
  } catch {
    // ignore storage quota
  }
}

export async function loadRecentLoginAccounts(): Promise<RecentLoginAccount[]> {
  const local = readLocalRecentLoginAccounts();
  if (typeof window === "undefined") return local;
  try {
    const res = await fetch(`${BRIDGE_BASE}/api/bridge/recent-logins`, {
      headers: { "X-Evo-Local-Only": "1" },
      signal: AbortSignal.timeout(1800),
    });
    if (!res.ok) return local;
    const data = await res.json().catch(() => null);
    if (data?.ok && Array.isArray(data.accounts)) {
      const merged = mergeAccounts(data.accounts, local);
      writeLocalRecentLoginAccounts(merged);
      return merged;
    }
  } catch {
    // Conector offline: usa fallback local
  }
  return local;
}

export async function recordRecentLoginAccount(input: {
  email: string;
  nome?: string;
  empresa?: string;
  role?: string;
}): Promise<RecentLoginAccount[]> {
  const email = String(input.email || "").trim();
  const local = readLocalRecentLoginAccounts();
  if (!email) return local;

  const entry: RecentLoginAccount = {
    email,
    nome: String(input.nome || "").trim(),
    empresa: String(input.empresa || "").trim(),
    role: String(input.role || "").trim(),
    last_used_at: new Date().toISOString(),
  };
  const updatedLocal = mergeAccounts([entry], local);
  writeLocalRecentLoginAccounts(updatedLocal);

  if (typeof window === "undefined") return updatedLocal;
  try {
    const res = await fetch(`${BRIDGE_BASE}/api/bridge/recent-logins`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Evo-Local-Only": "1" },
      body: JSON.stringify({
        email: entry.email,
        nome: entry.nome,
        empresa: entry.empresa,
        role: entry.role,
      }),
      signal: AbortSignal.timeout(1800),
    });
    void touchEvoSessionActivity();
    if (res.ok) {
      const data = await res.json().catch(() => null);
      if (data?.ok && Array.isArray(data.accounts)) {
        const merged = mergeAccounts(data.accounts, updatedLocal);
        writeLocalRecentLoginAccounts(merged);
        return merged;
      }
    }
  } catch {
    // Conector offline: fica guardado no browser local
  }
  return updatedLocal;
}

export async function removeRecentLoginAccount(email: string): Promise<RecentLoginAccount[]> {
  const clean = String(email || "").trim().toLowerCase();
  const local = readLocalRecentLoginAccounts();
  if (!clean) return local;
  const filtered = local.filter((a) => a.email.toLowerCase() !== clean);
  writeLocalRecentLoginAccounts(filtered);

  if (typeof window === "undefined") return filtered;
  try {
    const res = await fetch(`${BRIDGE_BASE}/api/bridge/recent-logins/remove`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Evo-Local-Only": "1" },
      body: JSON.stringify({ email }),
      signal: AbortSignal.timeout(1800),
    });
    if (res.ok) {
      const data = await res.json().catch(() => null);
      if (data?.ok && Array.isArray(data.accounts)) {
        const remoteFiltered = mergeAccounts(data.accounts, []).filter(
          (a) => a.email.toLowerCase() !== clean
        );
        writeLocalRecentLoginAccounts(remoteFiltered);
        return remoteFiltered;
      }
    }
  } catch {
    // ignore
  }
  return filtered;
}

export function readLocalIdleTimeoutMinutes(): number {
  if (typeof window === "undefined") return DEFAULT_IDLE_TIMEOUT_MINUTES;
  try {
    return normalizeIdleMinutes(localStorage.getItem(IDLE_TIMEOUT_LS_KEY));
  } catch {
    return DEFAULT_IDLE_TIMEOUT_MINUTES;
  }
}

export function writeLocalIdleTimeoutMinutes(minutes: number): number {
  const clean = normalizeIdleMinutes(minutes);
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(IDLE_TIMEOUT_LS_KEY, String(clean));
    } catch {
      // ignore
    }
  }
  return clean;
}

export async function touchEvoSessionActivity(): Promise<{ lastActivityMs: number; idleTimeoutMinutes: number } | null> {
  if (typeof window === "undefined") return null;
  try {
    const res = await fetch(`${BRIDGE_BASE}/api/bridge/session-activity`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Evo-Local-Only": "1" },
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (!data?.ok) return null;
    const mins = writeLocalIdleTimeoutMinutes(Number(data.idle_timeout_minutes));
    return {
      lastActivityMs: Number(data.last_activity_ms) || Date.now(),
      idleTimeoutMinutes: mins,
    };
  } catch {
    return null;
  }
}

async function fetchEvoSessionActivity(): Promise<{ lastActivityMs: number; idleTimeoutMinutes: number } | null> {
  if (typeof window === "undefined") return null;
  try {
    const res = await fetch(`${BRIDGE_BASE}/api/bridge/session-activity`, {
      headers: { "X-Evo-Local-Only": "1" },
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (!data?.ok) return null;
    const mins = writeLocalIdleTimeoutMinutes(Number(data.idle_timeout_minutes));
    return {
      lastActivityMs: Number(data.last_activity_ms) || 0,
      idleTimeoutMinutes: mins,
    };
  } catch {
    return null;
  }
}

export function markIdleLogoutReason(minutes: number): void {
  if (typeof window === "undefined") return;
  const clean = normalizeIdleMinutes(minutes);
  try {
    sessionStorage.setItem(
      IDLE_LOGOUT_SS_KEY,
      `Sessão encerrada automaticamente após ${clean} minutos de inatividade por segurança.`
    );
  } catch {
    // ignore
  }
}

export function consumeIdleLogoutReason(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const msg = sessionStorage.getItem(IDLE_LOGOUT_SS_KEY);
    if (msg) {
      sessionStorage.removeItem(IDLE_LOGOUT_SS_KEY);
      return msg;
    }
  } catch {
    // ignore
  }
  return null;
}

export function useEvoInactivityLogout(options: { enabled: boolean; onLogout: () => void }): void {
  const { enabled, onLogout } = options;
  const onLogoutRef = useRef(onLogout);
  onLogoutRef.current = onLogout;

  const lastActivityRef = useRef<number>(Date.now());
  const lastBridgePingRef = useRef<number>(0);
  const timeoutMinutesRef = useRef<number>(readLocalIdleTimeoutMinutes());
  const loggedOutRef = useRef<boolean>(false);

  useEffect(() => {
    if (!enabled) {
      loggedOutRef.current = false;
      return;
    }

    loggedOutRef.current = false;
    lastActivityRef.current = Date.now();
    lastBridgePingRef.current = Date.now();
    timeoutMinutesRef.current = readLocalIdleTimeoutMinutes();
    void touchEvoSessionActivity().then((res) => {
      if (res) {
        timeoutMinutesRef.current = res.idleTimeoutMinutes;
      }
    });

    const recordLocalActivity = () => {
      const now = Date.now();
      if (now - lastActivityRef.current < 5000) return;
      lastActivityRef.current = now;
      if (now - lastBridgePingRef.current >= 45000) {
        lastBridgePingRef.current = now;
        void touchEvoSessionActivity().then((res) => {
          if (res) {
            timeoutMinutesRef.current = res.idleTimeoutMinutes;
          }
        });
      }
    };

    const evaluateIdle = async () => {
      if (loggedOutRef.current) return;
      const now = Date.now();
      const timeoutMs = timeoutMinutesRef.current * 60_000;
      if (now - lastActivityRef.current < timeoutMs) return;

      const remote = await fetchEvoSessionActivity();
      if (loggedOutRef.current) return;
      if (remote) {
        timeoutMinutesRef.current = remote.idleTimeoutMinutes;
        if (remote.lastActivityMs > lastActivityRef.current) {
          lastActivityRef.current = remote.lastActivityMs;
        }
        const effectiveTimeoutMs = remote.idleTimeoutMinutes * 60_000;
        if (Date.now() - lastActivityRef.current < effectiveTimeoutMs) {
          return;
        }
      }

      loggedOutRef.current = true;
      markIdleLogoutReason(timeoutMinutesRef.current);
      onLogoutRef.current();
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void evaluateIdle();
      }
    };

    const events: Array<keyof WindowEventMap> = [
      "mousemove",
      "mousedown",
      "keydown",
      "scroll",
      "touchstart",
      "click",
    ];
    events.forEach((evt) => window.addEventListener(evt, recordLocalActivity, { passive: true }));
    document.addEventListener("visibilitychange", onVisibility);

    const timer = window.setInterval(() => {
      void evaluateIdle();
    }, 20_000);

    return () => {
      window.clearInterval(timer);
      events.forEach((evt) => window.removeEventListener(evt, recordLocalActivity));
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enabled]);
}
