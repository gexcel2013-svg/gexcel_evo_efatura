import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, Download, HardDrive, RefreshCw, Sparkles, X } from "lucide-react";

export interface VersionManifestPayload {
  appCode?: string;
  version: string;
  build: string;
  releasedAt?: string;
}

interface ConnectorState {
  online: boolean;
  version: string;
  latestVersion: string;
  channel: "dev" | "beta" | "stable";
  autoUpdate: boolean;
  fullZipUrl: string;
  updateAvailable: boolean;
  needsChannelSwitch: boolean;
}

interface EvoVersionWatchBadgeProps {
  currentVersion: string;
  currentBuild: string;
  channel?: "DEV" | "BETA" | "STABLE" | string;
  domainLabel?: string;
  compact?: boolean;
  showFloatingBanner?: boolean;
  watchConnector?: boolean;
}

const LOCAL_BRIDGE_BASE = "http://127.0.0.1:8095";

function detectChannelFromHost(): "DEV" | "BETA" | "STABLE" {
  if (typeof window === "undefined") return "STABLE";
  const h = window.location.hostname.toLowerCase();
  if (h.startsWith("dev.") || h === "localhost" || h === "127.0.0.1") return "DEV";
  if (h.startsWith("beta.") || h.startsWith("staging.")) return "BETA";
  return "STABLE";
}

function normalizeConnectorChannel(raw?: string, appChannel?: string): "dev" | "beta" | "stable" {
  const c = String(raw || "").toLowerCase();
  if (c === "dev" || c === "beta" || c === "stable") return c;
  const ac = String(appChannel || "").toUpperCase();
  if (ac.includes("DEV")) return "dev";
  if (ac.includes("BETA")) return "beta";
  return "stable";
}

function parseSemver(v: string): [number, number, number] {
  const parts = String(v || "")
    .trim()
    .replace(/^v/i, "")
    .split(".")
    .map((p) => parseInt(p.replace(/\D+.*$/, ""), 10) || 0);
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] > pb[i]) return 1;
    if (pa[i] < pb[i]) return -1;
  }
  return 0;
}

function getDefaultDownloadUrl(ch: "dev" | "beta" | "stable"): string {
  if (ch === "dev") return "https://downloads.evogex.com/dev/evoGex_Conector_Local_Setup.exe";
  if (ch === "beta") return "https://downloads.evogex.com/beta/evoGex_Conector_Local_Setup.exe";
  return "https://downloads.evogex.com/evoGex_Conector_Local_Setup.exe";
}

function getConnectorManifestUrl(ch: "dev" | "beta" | "stable"): string {
  if (ch === "dev") return "https://downloads.evogex.com/dev/conector_manifest.json";
  if (ch === "beta") return "https://downloads.evogex.com/beta/conector_manifest.json";
  return "https://downloads.evogex.com/conector_manifest.json";
}

function getInitialBundleSignature(): string {
  if (typeof document === "undefined") return "";
  const scripts = Array.from(document.querySelectorAll('script[src*="/assets/"]'));
  return scripts.map((s) => s.getAttribute("src") || "").join("|");
}

export function EvoVersionWatchBadge({
  currentVersion,
  currentBuild,
  channel,
  domainLabel,
  compact = false,
  showFloatingBanner = true,
  watchConnector = true,
}: EvoVersionWatchBadgeProps) {
  const activeChannel = channel || detectChannelFromHost();
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [remoteVersion, setRemoteVersion] = useState<string>(currentVersion);
  const [remoteBuild, setRemoteBuild] = useState<string>(currentBuild);
  const [checking, setChecking] = useState(false);
  const [justCheckedOk, setJustCheckedOk] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const initialSignatureRef = useRef<string>("");

  const [connector, setConnector] = useState<ConnectorState>({
    online: false,
    version: "",
    latestVersion: "",
    channel: normalizeConnectorChannel(undefined, activeChannel),
    autoUpdate: false,
    fullZipUrl: getDefaultDownloadUrl(normalizeConnectorChannel(undefined, activeChannel)),
    updateAvailable: false,
    needsChannelSwitch: false,
  });
  const [connectorChecking, setConnectorChecking] = useState(false);
  const [connectorJustCheckedOk, setConnectorJustCheckedOk] = useState(false);
  const [connectorUpdating, setConnectorUpdating] = useState(false);
  const [connectorFeedback, setConnectorFeedback] = useState<{ tone: "ok" | "err"; text: string; manual?: boolean } | null>(null);
  const [connectorBannerDismissed, setConnectorBannerDismissed] = useState(false);
  const silentUpdateBusyRef = useRef(false);

  useEffect(() => {
    initialSignatureRef.current = getInitialBundleSignature();
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      if (params.get("simular_update") === "1") {
        const nextNum = parseInt(currentBuild.replace(/\D+/g, "") || "1", 10) + 1;
        const nextBuild = `Build #${String(nextNum).padStart(2, "0")}`;
        setRemoteVersion(currentVersion);
        setRemoteBuild(nextBuild);
        setUpdateAvailable(true);
      }
    }
  }, [currentBuild, currentVersion]);

  const checkRemoteVersion = useCallback(
    async (manual = false) => {
      if (typeof window === "undefined") return;
      if (manual) setChecking(true);
      try {
        const res = await fetch(`/version.json?t=${Date.now()}`, {
          cache: "no-store",
          headers: {
            "Cache-Control": "no-cache, no-store, must-revalidate",
            Pragma: "no-cache",
          },
        });
        if (res.ok) {
          const data = (await res.json()) as VersionManifestPayload;
          if (data && data.build) {
            const remoteB = data.build.trim();
            const currentB = currentBuild.trim();
            const remoteV = (data.version || currentVersion).trim();
            if (remoteB !== currentB || remoteV !== currentVersion.trim()) {
              const appliedKey = `${remoteV}|${remoteB}`;
              const alreadyApplied =
                typeof sessionStorage !== "undefined" &&
                sessionStorage.getItem("evogex_applied_build") === appliedKey;
              if (!alreadyApplied) {
                setRemoteVersion(remoteV);
                setRemoteBuild(remoteB);
                setUpdateAvailable(true);
                setBannerDismissed(false);
                if (manual) setChecking(false);
                return;
              }
            }
            setUpdateAvailable(false);
            if (manual) {
              setJustCheckedOk(true);
              window.setTimeout(() => setJustCheckedOk(false), 2500);
              setChecking(false);
            }
            return;
          }
        }

        if (initialSignatureRef.current) {
          const htmlRes = await fetch(`/index.html?t=${Date.now()}`, {
            cache: "no-store",
          });
          if (htmlRes.ok) {
            const htmlText = await htmlRes.text();
            const matches = Array.from(
              htmlText.matchAll(/src="(\/assets\/[^"]+\.js)"/g)
            ).map((m) => m[1]);
            const remoteSig = matches.join("|");
            if (remoteSig && remoteSig !== initialSignatureRef.current) {
              const nextNum = parseInt(currentBuild.replace(/\D+/g, "") || "1", 10) + 1;
              setRemoteBuild(`Build #${String(nextNum).padStart(2, "0")}`);
              setUpdateAvailable(true);
              setBannerDismissed(false);
              if (manual) setChecking(false);
              return;
            }
          }
        }

        if (manual) {
          setJustCheckedOk(true);
          window.setTimeout(() => setJustCheckedOk(false), 2500);
        }
      } catch {
        // Silencioso em background
      } finally {
        if (manual) setChecking(false);
      }
    },
    [currentBuild, currentVersion]
  );

  const checkConnectorVersion = useCallback(
    async (manual = false) => {
      if (typeof window === "undefined" || !watchConnector) return;
      if (manual) {
        setConnectorChecking(true);
        setConnectorFeedback(null);
      }
      try {
        const ctrl = new AbortController();
        const t = window.setTimeout(() => ctrl.abort(), 3500);
        let hData: Record<string, unknown> | null = null;
        try {
          const hRes = await fetch(`${LOCAL_BRIDGE_BASE}/api/bridge/health`, {
            method: "GET",
            headers: { "X-Evo-Local-Only": "1" },
            signal: ctrl.signal,
          });
          if (hRes.ok) {
            hData = (await hRes.json().catch(() => null)) as Record<string, unknown> | null;
          }
        } finally {
          window.clearTimeout(t);
        }

        const isLocalBridge =
          Boolean(hData) &&
          String(hData?.signature || "").includes("Gexcel SafeDrive Bridge") &&
          hData?.cloud_mode === false;

        if (!isLocalBridge || !hData) {
          setConnector((prev) => (prev.online ? { ...prev, online: false, updateAvailable: false } : prev));
          return;
        }

        const installedVer = String(hData.version || "").trim();
        const autoUpd = Boolean(hData.auto_update);
        const appCh = normalizeConnectorChannel(undefined, activeChannel);
        const installedCh = normalizeConnectorChannel(String(hData.channel || ""), activeChannel);
        const connCh = appCh === "dev" ? "dev" : installedCh;
        const needsSwitch =
          appCh === "dev" &&
          installedCh !== "dev" &&
          compareSemver(installedVer, "2.5.21") < 0;

        let latestVer = installedVer;
        let fullZipUrl = getDefaultDownloadUrl(connCh);
        let foundRemote = false;

        // 1. Consulta leve à Hetzner via rota /api/bridge/connector-latest (mesma origem, sem CORS)
        try {
          const ctrlLat = new AbortController();
          const tLat = window.setTimeout(() => ctrlLat.abort(), 3500);
          try {
            const latRes = await fetch(
              `/api/bridge/connector-latest?channel=${encodeURIComponent(connCh)}&t=${Date.now()}`,
              { cache: "no-store", signal: ctrlLat.signal }
            );
            if (latRes.ok) {
              const latJson = (await latRes.json().catch(() => null)) as Record<string, unknown> | null;
              if (latJson?.ok && latJson?.version) {
                latestVer = String(latJson.version).trim();
                const dlUrl = latJson.installer_url || latJson.full_zip_url;
                if (dlUrl) {
                  fullZipUrl = String(dlUrl);
                }
                foundRemote = true;
              }
            }
          } finally {
            window.clearTimeout(tLat);
          }
        } catch {
          // segue para fallback universal em downloads.evogex.com
        }

        // 2. Fallback universal direto em downloads.evogex.com (CORS * ativo, funciona em qualquer app)
        if (!foundRemote) {
          try {
            const ctrlMan = new AbortController();
            const tMan = window.setTimeout(() => ctrlMan.abort(), 3500);
            try {
              const manRes = await fetch(`${getConnectorManifestUrl(connCh)}?t=${Date.now()}`, {
                cache: "no-store",
                signal: ctrlMan.signal,
              });
              if (manRes.ok) {
                const manJson = (await manRes.json().catch(() => null)) as Record<string, unknown> | null;
                if (manJson?.version) {
                  latestVer = String(manJson.version).trim();
                  const dlUrl = manJson.installer_url || manJson.full_zip_url;
                  if (dlUrl) {
                    fullZipUrl = String(dlUrl);
                  }
                  foundRemote = true;
                }
              }
            } finally {
              window.clearTimeout(tMan);
            }
          } catch {
            // segue para fallback no próprio Conector Local
          }
        }

        // 3. Fallback direto no próprio Conector Local se já suportar check-update
        if (!foundRemote && autoUpd) {
          try {
            const ctrlChk = new AbortController();
            const tChk = window.setTimeout(() => ctrlChk.abort(), 4500);
            try {
              const chkRes = await fetch(`${LOCAL_BRIDGE_BASE}/api/bridge/check-update`, {
                method: "POST",
                headers: { "Content-Type": "application/json", "X-Evo-Local-Only": "1" },
                body: JSON.stringify({ apply: false }),
                signal: ctrlChk.signal,
              });
              if (chkRes.ok) {
                const chkJson = (await chkRes.json().catch(() => null)) as Record<string, unknown> | null;
                if (chkJson?.latest_version) {
                  latestVer = String(chkJson.latest_version).trim();
                }
              }
            } finally {
              window.clearTimeout(tChk);
            }
          } catch {
            // ignore
          }
        }

        const hasUpdate = Boolean(installedVer && latestVer && compareSemver(latestVer, installedVer) > 0);
        setConnector({
          online: true,
          version: installedVer,
          latestVersion: latestVer || installedVer,
          channel: connCh,
          autoUpdate: autoUpd,
          fullZipUrl,
          updateAvailable: hasUpdate,
          needsChannelSwitch: hasUpdate && needsSwitch,
        });
        if (hasUpdate) {
          if (autoUpd && !needsSwitch) {
            let cooldownActive = false;
            try {
              const rawLock = localStorage.getItem("evogex_conector_autoupd_v2");
              if (rawLock) {
                const parsed = JSON.parse(rawLock) as { version?: string; ts?: number };
                if (
                  parsed?.version === latestVer &&
                  typeof parsed?.ts === "number" &&
                  Date.now() - parsed.ts < 180000
                ) {
                  cooldownActive = true;
                }
              }
            } catch {
              // ignore storage errors
            }
            if (!cooldownActive && !silentUpdateBusyRef.current) {
              try {
                localStorage.setItem(
                  "evogex_conector_autoupd_v2",
                  JSON.stringify({ version: latestVer, ts: Date.now() })
                );
              } catch {
                // ignore
              }
              void handleApplyConnectorUpdate(true, {
                channel: connCh,
                latestVersion: latestVer,
                autoUpdate: autoUpd,
                fullZipUrl,
                currentVersion: installedVer,
              });
            }
          } else if (!autoUpd) {
            setConnectorBannerDismissed(false);
          }
        } else if (manual) {
          setConnectorJustCheckedOk(true);
          window.setTimeout(() => setConnectorJustCheckedOk(false), 2600);
        }
      } catch {
        // Silencioso em background
      } finally {
        if (manual) setConnectorChecking(false);
      }
    },
    [activeChannel, watchConnector]
  );

  useEffect(() => {
    const initialTimer = window.setTimeout(() => {
      void checkRemoteVersion(false);
    }, 4000);
    const connInitialTimer = window.setTimeout(() => {
      void checkConnectorVersion(false);
    }, 2200);

    const interval = window.setInterval(() => {
      void checkRemoteVersion(false);
    }, 45000);
    const connInterval = window.setInterval(() => {
      void checkConnectorVersion(false);
    }, 90000);

    const onFocusOrVisible = () => {
      if (document.visibilityState === "visible") {
        void checkRemoteVersion(false);
        void checkConnectorVersion(false);
      }
    };

    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearTimeout(connInitialTimer);
      window.clearInterval(interval);
      window.clearInterval(connInterval);
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
    };
  }, [checkRemoteVersion, checkConnectorVersion]);

  const handleApplyUpdate = () => {
    try {
      const appliedKey = `${remoteVersion || currentVersion}|${remoteBuild || currentBuild}`;
      sessionStorage.setItem("evogex_applied_build", appliedKey);
    } catch {
      // ignore
    }
    const url = new URL(window.location.href);
    url.searchParams.delete("simular_update");
    url.searchParams.set("_v", String(Date.now()));
    window.location.replace(url.toString());
  };

  const probeConnectorUpgraded = async (targetVer: string): Promise<string> => {
    for (let attempt = 0; attempt < 12; attempt++) {
      await new Promise((r) => window.setTimeout(r, 1500));
      try {
        const pCtrl = new AbortController();
        const pT = window.setTimeout(() => pCtrl.abort(), 1500);
        try {
          const pRes = await fetch(`${LOCAL_BRIDGE_BASE}/api/bridge/health`, {
            method: "GET",
            headers: { "X-Evo-Local-Only": "1" },
            signal: pCtrl.signal,
          });
          if (pRes.ok) {
            const pJson = (await pRes.json().catch(() => null)) as Record<string, unknown> | null;
            const vNow = String(pJson?.version || "").trim();
            if (vNow && (!targetVer || compareSemver(vNow, targetVer) >= 0)) {
              return vNow;
            }
          }
        } finally {
          window.clearTimeout(pT);
        }
      } catch {
        // A aguardar reinício do serviço local
      }
    }
    return "";
  };

  const handleApplyConnectorUpdate = async (
    silent = false,
    override?: {
      channel: "dev" | "beta" | "stable";
      latestVersion: string;
      autoUpdate: boolean;
      fullZipUrl: string;
      currentVersion: string;
    }
  ) => {
    const effAuto = override ? override.autoUpdate : connector.autoUpdate;
    const effCh = override ? override.channel : connector.channel;
    const effTargetVer = override ? override.latestVersion : connector.latestVersion;
    const effZipUrl = override ? override.fullZipUrl : connector.fullZipUrl;
    const effCurVer = override ? override.currentVersion : connector.version;

    if (connectorUpdating || silentUpdateBusyRef.current) return;
    if (!override && connector.needsChannelSwitch) {
      if (!silent) {
        setConnectorFeedback({
          tone: "err",
          text: `Este computador tem o Conector no canal Stable (v${effCurVer}). Descarregue e execute o instalador Dev v${effTargetVer} uma vez para atualizar para o canal de testes.`,
          manual: true,
        });
      }
      return;
    }
    if (!effAuto) {
      if (!silent) {
        window.open(effZipUrl, "_blank", "noopener,noreferrer");
      }
      return;
    }

    silentUpdateBusyRef.current = true;
    setConnectorUpdating(true);
    if (!silent) {
      setConnectorFeedback(null);
    }
    try {
      const ctrl = new AbortController();
      const t = window.setTimeout(() => ctrl.abort(), 60000);
      let res: Response;
      try {
        res = await fetch(`${LOCAL_BRIDGE_BASE}/api/bridge/check-update`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Evo-Local-Only": "1" },
          body: JSON.stringify({ apply: true, channel: effCh }),
          signal: ctrl.signal,
        });
      } finally {
        window.clearTimeout(t);
      }

      if (res.status === 404) {
        setConnector((prev) => ({ ...prev, autoUpdate: false }));
        if (!silent) {
          setConnectorFeedback({
            tone: "err",
            text: "Esta versão do Conector requer atualização manual uma única vez pelo instalador.",
            manual: true,
          });
        }
        return;
      }

      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok) {
        if (!silent) {
          setConnectorFeedback({
            tone: "err",
            text: String(data?.error || "Não foi possível concluir a atualização automática neste momento."),
            manual: true,
          });
        }
        return;
      }

      if (data?.updated) {
        const targetVer = String(data.latest_version || effTargetVer);
        if (!silent) {
          setConnectorFeedback({
            tone: "ok",
            text: `A aplicar v${targetVer} e reiniciar o Conector...`,
            manual: true,
          });
        }

        const confirmedVer = await probeConnectorUpgraded(targetVer);
        const finalVer = confirmedVer || targetVer;
        if (confirmedVer || data?.update_method === "pyd_patch") {
          setConnector((prev) => ({
            ...prev,
            online: true,
            version: finalVer,
            latestVersion: finalVer,
            updateAvailable: false,
          }));
        }
        if (!silent) {
          setConnectorFeedback({
            tone: "ok",
            text: `Conector atualizado para v${finalVer}!`,
            manual: true,
          });
          window.setTimeout(() => {
            setConnectorFeedback(null);
            setConnectorBannerDismissed(true);
          }, 3500);
        }
      } else if (data?.ok) {
        const curV = String(data.current_version || effCurVer);
        if (effTargetVer && compareSemver(effTargetVer, curV) > 0) {
          setConnector((prev) => ({
            ...prev,
            version: curV,
            latestVersion: effTargetVer,
            updateAvailable: true,
            needsChannelSwitch: true,
          }));
          if (!silent) {
            setConnectorFeedback({
              tone: "err",
              text: `Este computador tem o Conector no canal Stable (v${curV}). Descarregue e execute o instalador Dev v${effTargetVer} uma vez para atualizar para o canal de testes.`,
              manual: true,
            });
          }
        } else {
          setConnector((prev) => ({
            ...prev,
            version: curV,
            latestVersion: curV,
            updateAvailable: false,
            needsChannelSwitch: false,
          }));
          if (!silent) {
            setConnectorFeedback({
              tone: "ok",
              text: `Conector já está na versão mais recente (v${curV}).`,
              manual: true,
            });
            window.setTimeout(() => setConnectorFeedback(null), 3000);
          }
        }
      } else if (!silent) {
        setConnectorFeedback({
          tone: "err",
          text: String(data?.error || "Não foi possível atualizar o Conector."),
          manual: true,
        });
      }
    } catch {
      const confirmedVer = await probeConnectorUpgraded(effTargetVer);
      if (confirmedVer) {
        setConnector((prev) => ({
          ...prev,
          online: true,
          version: confirmedVer,
          latestVersion: confirmedVer,
          updateAvailable: false,
        }));
        if (!silent) {
          setConnectorFeedback({
            tone: "ok",
            text: `Conector atualizado para v${confirmedVer}!`,
            manual: true,
          });
          window.setTimeout(() => {
            setConnectorFeedback(null);
            setConnectorBannerDismissed(true);
          }, 3500);
        }
      } else if (!silent) {
        setConnectorFeedback({
          tone: "err",
          text: "O Conector Local demorou mais do que o esperado a responder. Pode tentar novamente ou usar o instalador alternativo.",
          manual: true,
        });
      }
    } finally {
      silentUpdateBusyRef.current = false;
      setConnectorUpdating(false);
    }
  };

  const handleBadgeClick = (e: React.MouseEvent) => {
    if (e.shiftKey) {
      const nextNum = parseInt(currentBuild.replace(/\D+/g, "") || "1", 10) + 1;
      const nextBuild = `Build #${String(nextNum).padStart(2, "0")}`;
      setRemoteVersion(currentVersion);
      setRemoteBuild(nextBuild);
      setUpdateAvailable(true);
      setBannerDismissed(false);
      return;
    }
    if (updateAvailable) {
      handleApplyUpdate();
    } else {
      void checkRemoteVersion(true);
    }
  };

  const handleConnectorBadgeClick = (e: React.MouseEvent) => {
    if (e.shiftKey && connector.version) {
      const [maj, min, pat] = parseSemver(connector.version);
      const nextVer = `${maj}.${min}.${pat + 1}`;
      setConnector((prev) => ({
        ...prev,
        latestVersion: nextVer,
        updateAvailable: true,
      }));
      setConnectorFeedback(null);
      setConnectorBannerDismissed(false);
      return;
    }
    if (connector.updateAvailable) {
      void handleApplyConnectorUpdate(false);
    } else {
      void checkConnectorVersion(true);
    }
  };

  const channelBadgeStyle =
    activeChannel === "DEV" || String(activeChannel).includes("DEV")
      ? "bg-amber-100 text-amber-900 dark:bg-[#241a08] dark:text-amber-300 border-amber-400 dark:border-amber-700"
      : activeChannel === "BETA" || String(activeChannel).includes("BETA")
        ? "bg-sky-100 text-sky-900 dark:bg-[#0a1929] dark:text-sky-300 border-sky-400 dark:border-sky-700"
        : "bg-emerald-50 text-emerald-900 dark:bg-[#091e1a] dark:text-emerald-300 border-emerald-300 dark:border-emerald-700";

  const showAppPopup = showFloatingBanner && updateAvailable && !bannerDismissed;
  const showConnectorPopup =
    showFloatingBanner &&
    watchConnector &&
    connector.online &&
    ((!connector.autoUpdate && connector.updateAvailable && !connectorBannerDismissed) ||
      Boolean(connectorFeedback?.manual));

  const isLegacyConnector =
    !connector.autoUpdate &&
    Boolean(connector.version) &&
    compareSemver(connector.version, "2.5.4") < 0;

  return (
    <>
      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
        {updateAvailable ? (
          <button
            type="button"
            onClick={handleApplyUpdate}
            title={`Nova versão disponível no canal ${activeChannel}: ${remoteVersion} · ${remoteBuild}. Clique para atualizar já.`}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[10px] font-mono font-bold bg-amber-400 text-slate-950 dark:bg-amber-400 dark:text-slate-950 border-2 border-amber-600 shadow-md animate-pulse cursor-pointer shrink-0"
          >
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-slate-950 opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-slate-950" />
            </span>
            <span>
              {compact
                ? `⚡ Atualizar (${remoteBuild})`
                : `⚡ Nova ${remoteBuild} disponível · Clique p/ atualizar`}
            </span>
          </button>
        ) : (
          <button
            type="button"
            onClick={handleBadgeClick}
            title={`Canal ${activeChannel} · ${currentVersion} · ${currentBuild}. Clique para verificar atualizações agora (Shift+Clique para testar aviso).`}
            className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[10px] font-mono font-semibold border transition-colors cursor-pointer shrink-0 ${channelBadgeStyle}`}
          >
            <RefreshCw
              size={10}
              className={checking ? "animate-spin" : "opacity-80"}
            />
            <span>
              {justCheckedOk
                ? `✓ Atualizado (${currentBuild})`
                : compact
                  ? `${currentVersion} · ${currentBuild}`
                  : `${domainLabel ? `${domainLabel} · ` : ""}${currentVersion} · ${currentBuild}`}
            </span>
          </button>
        )}

        {watchConnector && connector.online && connector.version && (
          connector.updateAvailable ? (
            <button
              type="button"
              onClick={handleConnectorBadgeClick}
              disabled={connectorUpdating}
              title={`Nova versão do Conector Local disponível: v${connector.version} → v${connector.latestVersion}. Clique para atualizar agora.`}
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[10px] font-mono font-bold bg-sky-600 text-white dark:bg-sky-500 dark:text-slate-950 border-2 border-sky-800 dark:border-sky-300 shadow-md animate-pulse cursor-pointer shrink-0 disabled:opacity-70"
            >
              <RefreshCw size={10} className={connectorUpdating ? "animate-spin" : ""} />
              <span>
                {connectorUpdating
                  ? "A atualizar Conector..."
                  : compact
                    ? `⚡ Conector v${connector.latestVersion}`
                    : `⚡ Conector v${connector.version} → v${connector.latestVersion}`}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleConnectorBadgeClick}
              title={`Conector Local evoGex v${connector.version} ativo neste computador. Clique para verificar atualizações (Shift+Clique para testar aviso).`}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-mono font-semibold border border-slate-300 dark:border-[#222f3e] bg-slate-100 dark:bg-[#0e1b29] text-slate-800 dark:text-slate-200 hover:border-sky-400 dark:hover:border-sky-600 transition-colors cursor-pointer shrink-0"
            >
              {connectorChecking ? (
                <RefreshCw size={10} className="animate-spin text-sky-600 dark:text-sky-400" />
              ) : (
                <HardDrive size={10} className="text-emerald-600 dark:text-emerald-400" />
              )}
              <span>
                {connectorJustCheckedOk
                  ? `✓ Conector v${connector.version}`
                  : `Conector v${connector.version}`}
              </span>
            </button>
          )
        )}
      </div>

      {(showAppPopup || showConnectorPopup) &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2.5 items-end max-w-md">
          {showConnectorPopup && (
            <div className="w-full rounded-xl border-2 border-sky-500 bg-white dark:bg-[#0c1520] p-3.5 shadow-2xl flex items-start gap-3">
              <div className="h-9 w-9 rounded-lg bg-sky-100 dark:bg-[#0a1929] border border-sky-400 dark:border-sky-600 flex items-center justify-center text-sky-700 dark:text-sky-300 shrink-0">
                {connectorFeedback?.tone === "ok" && !connector.updateAvailable ? (
                  <CheckCircle2 size={18} className="text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <HardDrive size={18} className={connectorUpdating ? "animate-pulse" : ""} />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase bg-sky-600 text-white dark:bg-sky-400 dark:text-slate-950">
                    {connector.updateAvailable && (
                      <span className="h-1.5 w-1.5 rounded-full bg-white dark:bg-slate-950 animate-ping" />
                    )}
                    CONECTOR LOCAL
                  </span>
                  <span className="text-[11px] font-mono font-bold text-slate-900 dark:text-slate-100">
                    {connector.updateAvailable
                      ? `v${connector.version} → v${connector.latestVersion}`
                      : `v${connector.version}`}
                  </span>
                </div>
                <p className="mt-1 text-xs font-medium text-slate-700 dark:text-slate-300 leading-snug">
                  {connectorFeedback
                    ? connectorFeedback.text
                    : connector.autoUpdate
                      ? "Há uma nova versão do Conector Local disponível. Clique para atualizar e reiniciar automaticamente."
                      : isLegacyConnector
                        ? "A versão instalada do Conector é anterior à atualização automática. Descarregue e instale o novo pacote uma única vez."
                        : "Foi publicada uma nova versão do Conector Local neste canal. Descarregue o pacote ou reinicie o Conector."}
                </p>
                {connector.updateAvailable && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    {connector.autoUpdate ? (
                      <>
                        <button
                          type="button"
                          disabled={connectorUpdating}
                          onClick={() => void handleApplyConnectorUpdate(false)}
                          title="Tenta aplicar a atualização automática do Conector Local neste computador"
                          className="h-7 px-3 rounded-md bg-[#0284c7] hover:bg-[#0369a1] text-white text-[11px] font-mono font-bold uppercase tracking-wider flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-60"
                        >
                          <RefreshCw size={12} className={connectorUpdating ? "animate-spin" : ""} />
                          <span>
                            {connectorUpdating
                              ? "A atualizar..."
                              : connectorFeedback?.tone === "err"
                                ? "Tentar Novamente"
                                : "Atualizar Conector"}
                          </span>
                        </button>
                        {connectorFeedback?.tone === "err" && (
                          <a
                            href={connector.fullZipUrl}
                            download={`evoGex_Conector_Local_Setup_v${connector.latestVersion || "latest"}.exe`}
                            onClick={(e) => {
                              e.currentTarget.href = `${connector.fullZipUrl}?v=${encodeURIComponent(connector.latestVersion || "latest")}&t=${Date.now()}`;
                            }}
                            title="Descarregar o instalador oficial assinado (.exe) em caso de falha persistente"
                            className="h-7 px-2.5 rounded-md border border-slate-300 dark:border-[#222f3e] bg-slate-100 dark:bg-[#13202e] text-slate-800 dark:text-slate-200 text-[10.5px] font-mono hover:border-sky-500 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Download size={11} />
                            <span>
                              {connector.needsChannelSwitch
                                ? `Descarregar Instalador Dev v${connector.latestVersion}`
                                : "Instalador alternativo"}
                            </span>
                          </a>
                        )}
                      </>
                    ) : (
                      <a
                        href={connector.fullZipUrl}
                        download={`evoGex_Conector_Local_Setup_v${connector.latestVersion || "latest"}.exe`}
                        onClick={(e) => {
                          e.currentTarget.href = `${connector.fullZipUrl}?v=${encodeURIComponent(connector.latestVersion || "latest")}&t=${Date.now()}`;
                        }}
                        title="Descarregar o instalador oficial assinado (.exe) do Conector Local"
                        className="h-7 px-3 rounded-md bg-[#0284c7] hover:bg-[#0369a1] text-white text-[11px] font-mono font-bold uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                      >
                        <Download size={12} />
                        <span>Descarregar Instalador v{connector.latestVersion}</span>
                      </a>
                    )}
                    <button
                      type="button"
                      disabled={connectorUpdating}
                      onClick={() => setConnectorBannerDismissed(true)}
                      title="Ocultar este aviso por agora (o selo do Conector continua a piscar)"
                      className="h-7 px-2.5 rounded-md border border-slate-300 dark:border-[#222f3e] bg-slate-100 dark:bg-[#13202e] text-slate-700 dark:text-slate-300 text-[10.5px] font-mono hover:text-slate-950 dark:hover:text-white cursor-pointer"
                    >
                      Mais tarde
                    </button>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setConnectorBannerDismissed(true);
                  setConnectorFeedback(null);
                }}
                title="Fechar aviso"
                className="text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>
          )}

          {showAppPopup && (
            <div className="w-full rounded-xl border-2 border-amber-500 bg-white dark:bg-[#0c1520] p-3.5 shadow-2xl flex items-start gap-3">
              <div className="h-9 w-9 rounded-lg bg-amber-100 dark:bg-[#241a08] border border-amber-400 dark:border-amber-600 flex items-center justify-center text-amber-700 dark:text-amber-300 shrink-0 animate-pulse">
                <Sparkles size={18} />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase bg-amber-400 text-slate-950">
                    <span className="h-1.5 w-1.5 rounded-full bg-slate-950 animate-ping" />
                    NOVA VERSÃO · {activeChannel}
                  </span>
                  <span className="text-[11px] font-mono font-bold text-slate-900 dark:text-slate-100">
                    {remoteVersion} · {remoteBuild}
                  </span>
                </div>
                <p className="mt-1 text-xs font-medium text-slate-700 dark:text-slate-300 leading-snug">
                  Foi publicada uma atualização neste canal. Atualize a página para carregar a nova versão.
                </p>
                <div className="mt-2.5 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleApplyUpdate}
                    title="Recarregar a página com a nova versão da aplicação"
                    className="h-7 px-3 rounded-md bg-[#0284c7] hover:bg-[#0369a1] text-white text-[11px] font-mono font-bold uppercase tracking-wider flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <RefreshCw size={12} />
                    <span>Atualizar Agora</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setBannerDismissed(true)}
                    title="Ocultar aviso por agora (o selo no topo continua a piscar)"
                    className="h-7 px-2.5 rounded-md border border-slate-300 dark:border-[#222f3e] bg-slate-100 dark:bg-[#13202e] text-slate-700 dark:text-slate-300 text-[10.5px] font-mono hover:text-slate-950 dark:hover:text-white cursor-pointer"
                  >
                    Mais tarde
                  </button>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setBannerDismissed(true)}
                title="Fechar aviso (o selo no topo continua a piscar)"
                className="text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>
          )}
        </div>,
          document.body
        )}
    </>
  );
}
