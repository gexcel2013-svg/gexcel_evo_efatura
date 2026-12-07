import React, { useState, useEffect, useRef } from "react";
import {
  Lock,
  User,
  ShieldAlert,
  ArrowRight,
  Sun,
  Moon,
  ShieldCheck,
  KeyRound,
  Building2,
  Mail,
  Phone,
  Laptop,
  ChevronDown,
  Clock,
  X,
} from "lucide-react";
import { validateEmail, validatePhone } from "../lib/contactValidation";
import { obterDeviceIdPosto } from "../lib/localFsBridge";
import {
  consumeIdleLogoutReason,
  loadRecentLoginAccounts,
  markEvoSessionFreshLogin,
  readLocalRecentLoginAccounts,
  recordRecentLoginAccount,
  removeRecentLoginAccount,
  type RecentLoginAccount,
} from "../lib/evoSessionGuard";

export interface AuthenticatedEvoUser {
  id: string;
  username: string;
  nome: string;
  role: string;
  email: string;
  telefone?: string;
  token?: string;
  client_code?: string;
  session_context?: "OFFICE" | "TELEWORK";
  telework_expires_at?: string;
  offices?: any[];
  preferred_office_id?: string;
}

interface EvoLoginGateProps {
  appCodigo: string;
  appTitle: string;
  appSubtitle: string;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  onAuthenticated: (user: AuthenticatedEvoUser) => void;
}

interface InspectedTenant {
  id: string;
  token: string;
  client_code?: string;
  office_id?: string;
  office_seq?: number;
  office_name?: string;
  offices_count?: number;
  nome_empresa: string;
  nif: string;
  max_users: number;
  users_count: number;
  has_admin: boolean;
  expires_at: string;
}

const BLOCKED_DEV_IDENTIFIERS = new Set([
  "@gexcel",
  "gexcel",
  "@evogex",
  "evogex",
  "dev",
  "superadmin",
]);

export const EvoLoginGate: React.FC<EvoLoginGateProps> = ({
  appCodigo,
  appTitle,
  appSubtitle,
  theme,
  onToggleTheme,
  onAuthenticated,
}) => {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [idleLogoutNotice] = useState<string | null>(() => consumeIdleLogoutReason());
  const [recentAccounts, setRecentAccounts] = useState<RecentLoginAccount[]>(() =>
    readLocalRecentLoginAccounts()
  );
  const [isAccountsOpen, setIsAccountsOpen] = useState(false);
  const accountsDropdownRef = useRef<HTMLDivElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    void loadRecentLoginAccounts().then((list) => {
      if (active) setRecentAccounts(list);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const handleOutside = (evt: MouseEvent) => {
      if (accountsDropdownRef.current && !accountsDropdownRef.current.contains(evt.target as Node)) {
        setIsAccountsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  const filteredAccounts = React.useMemo(() => {
    const q = username.trim().toLowerCase();
    if (!q || recentAccounts.some((a) => a.email.toLowerCase() === q)) {
      return recentAccounts;
    }
    const matched = recentAccounts.filter(
      (a) =>
        a.email.toLowerCase().includes(q) ||
        a.nome.toLowerCase().includes(q) ||
        a.empresa.toLowerCase().includes(q)
    );
    return matched.length > 0 ? matched : recentAccounts;
  }, [recentAccounts, username]);

  const handleSelectAccount = (selectedEmail: string) => {
    setUsername(selectedEmail);
    setIsAccountsOpen(false);
    setTimeout(() => {
      passwordInputRef.current?.focus();
    }, 50);
  };

  const handleForgetAccount = async (e: React.MouseEvent, targetEmail: string) => {
    e.stopPropagation();
    const updated = await removeRecentLoginAccount(targetEmail);
    setRecentAccounts(updated);
  };
  const [error, setError] = useState<string | null>(() => {
    try {
      const kick = sessionStorage.getItem("gexcel_evo06_security_kick");
      if (kick) {
        sessionStorage.removeItem("gexcel_evo06_security_kick");
        return kick;
      }
    } catch {}
    return null;
  });

  const [inviteToken, setInviteToken] = useState<string>("");
  const [inspectedTenant, setInspectedTenant] = useState<InspectedTenant | null>(null);
  const [showManualTokenBox, setShowManualTokenBox] = useState(false);
  const [manualTokenInput, setManualTokenInput] = useState("");
  const [firstAdminNome, setFirstAdminNome] = useState("");
  const [firstAdminEmail, setFirstAdminEmail] = useState("");
  const [firstAdminTelefone, setFirstAdminTelefone] = useState("");
  const [firstOfficeName, setFirstOfficeName] = useState("Escritório Principal");
  const [firstOfficeNif, setFirstOfficeNif] = useState("");
  const [needsPairingCode, setNeedsPairingCode] = useState(false);
  const [pairingCode, setPairingCode] = useState("");
  const [onboardingTransferNeeded, setOnboardingTransferNeeded] = useState(false);
  const [onboardingTransferProof, setOnboardingTransferProof] = useState("");
  const [pendingTransferConfirm, setPendingTransferConfirm] = useState<{
    email: string;
    targetCompanyName: string;
  } | null>(null);
  const [transferProof, setTransferProof] = useState("");
  const [transferNewPassword, setTransferNewPassword] = useState("");
  const [transferSuccessMsg, setTransferSuccessMsg] = useState<string | null>(null);

  const inspectActivationToken = async (rawTok: string, silentIfOffline = false) => {
    const clean = rawTok.trim().toUpperCase();
    if (!clean) {
      if (!silentIfOffline) setError("Introduza o código do token de ativação.");
      return;
    }
    setLoading(true);
    if (!silentIfOffline) setError(null);
    try {
      const r = await fetch(`/api/auth/token/inspect?token=${encodeURIComponent(clean)}`);
      const data = await r.json().catch(() => null);
      if (data?.ok && data?.tenant) {
        setInviteToken(clean);
        setInspectedTenant(data.tenant);
        setFirstOfficeName(String(data.tenant.office_name || "Escritório Principal"));
        const rawNif = String(data.tenant.nif || "").replace(/\D/g, "");
        if (rawNif.length === 9 && !rawNif.startsWith("599000000")) {
          setFirstOfficeNif(rawNif);
        }
        setShowManualTokenBox(false);
      } else if (data?.error) {
        setError(data.error);
      } else if (!silentIfOffline) {
        setError("Token inválido ou expirado.");
      }
    } catch {
      if (!silentIfOffline) {
        setError("Não foi possível validar o token no servidor de autenticação.");
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlTok = (params.get("token") || "").trim().toUpperCase();
    if (!urlTok) return;
    setManualTokenInput(urlTok);
    void inspectActivationToken(urlTok, true);
  }, []);

  const handleActivateFirstAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    const p = password.trim();
    const n = firstAdminNome.trim();
    const oName = firstOfficeName.trim() || inspectedTenant?.office_name || "Escritório Principal";
    const oNif = firstOfficeNif.replace(/\D/g, "");
    if (!p || !n) {
      setError("Preencha o nome completo e a palavra-passe.");
      return;
    }
    if (oNif.length !== 9) {
      setError("Indique o NIF válido do escritório (9 dígitos).");
      return;
    }
    const checkEmail = validateEmail(firstAdminEmail);
    if (!checkEmail.valid) {
      setError(checkEmail.error);
      return;
    }
    const checkPhone = validatePhone(firstAdminTelefone, true);
    if (!checkPhone.valid) {
      setError(checkPhone.error);
      return;
    }
    if (BLOCKED_DEV_IDENTIFIERS.has(checkEmail.normalized.toLowerCase())) {
      setError("Por motivos de segurança, identificadores de desenvolvimento não podem ser utilizados.");
      return;
    }

    setLoading(true);
    setError(null);
    setTransferSuccessMsg(null);
    try {
      const onbProof = onboardingTransferProof.trim();
      const resp = await fetch("/api/auth/token/activate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Evo-Device-Id": obterDeviceIdPosto(),
        },
        body: JSON.stringify({
          token: inviteToken,
          nome: n,
          username: checkEmail.normalized,
          password: p,
          email: checkEmail.normalized,
          telefone: checkPhone.normalized,
          officeName: oName,
          officeNif: oNif,
          appCodigo,
          previousPassword: onbProof && !onbProof.toUpperCase().startsWith("TR-") ? onbProof : "",
          transferCode: onbProof.toUpperCase().startsWith("TR-") ? onbProof.toUpperCase() : "",
        }),
      });
      const data = await resp.json().catch(() => null);
      if (resp.ok && data?.ok && data?.user) {
        setOnboardingTransferNeeded(false);
        setOnboardingTransferProof("");
        const officesArr = data.offices || data.user?.offices || [];
        try {
          const clean = new URL(window.location.href);
          clean.searchParams.delete("token");
          window.history.replaceState({}, document.title, clean.pathname + clean.search + clean.hash);
        } catch {}
        const activatedUser: AuthenticatedEvoUser = {
          ...data.user,
          token: data.token,
          client_code: data.user?.client_code || inspectedTenant?.client_code,
          offices: officesArr,
          preferred_office_id: inspectedTenant?.office_id || officesArr?.[0]?.officeId,
        };
        void recordRecentLoginAccount({
          email: activatedUser.email || activatedUser.username,
          nome: activatedUser.nome,
          empresa: officesArr?.[0]?.officeName || inspectedTenant?.office_name || inspectedTenant?.nome_empresa || "",
          role: activatedUser.role,
        });
        markEvoSessionFreshLogin();
        onAuthenticated(activatedUser);
        return;
      }
      if (data?.code === "ACCOUNT_TRANSFER_ONBOARDING_REQUIRED") {
        setOnboardingTransferNeeded(true);
      }
      setError(data?.error || data?.detail || "Não foi possível ativar o convite.");
    } catch {
      setError("Não foi possível comunicar com o servidor de autenticação.");
    } finally {
      setLoading(false);
    }
  };

  const isDevChannel =
    typeof window !== "undefined" &&
    (window.location.hostname.startsWith("dev.") ||
      window.location.hostname === "localhost" ||
      window.location.hostname === "127.0.0.1");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const u = username.trim();
    const p = password.trim();
    if (!u || !p) {
      setError("Introduza o utilizador e a palavra-passe.");
      return;
    }
    if (!isDevChannel && BLOCKED_DEV_IDENTIFIERS.has(u.toLowerCase())) {
      setError(
        "Por motivos de segurança, as credenciais de desenvolvedor são exclusivas da consola central DEV e estão bloqueadas nas aplicações de clientes."
      );
      return;
    }

    setLoading(true);
    setError(null);
    setTransferSuccessMsg(null);
    try {
      const devId = obterDeviceIdPosto();
      const resp = await fetch("/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Evo-Device-Id": devId,
        },
        body: JSON.stringify({
          username: u,
          password: p,
          appCodigo,
          deviceId: devId,
          pairingCode: needsPairingCode ? pairingCode.trim().toUpperCase() : "",
        }),
      });
      const data = await resp.json().catch(() => null);
      if (resp.ok && data?.ok && data?.user) {
        setNeedsPairingCode(false);
        setPairingCode("");
        const officesArr = data.offices || data.user?.offices || [];
        const logged: AuthenticatedEvoUser = {
          ...data.user,
          token: data.token,
          client_code: data.user?.client_code || inspectedTenant?.client_code,
          session_context: data.user?.session_context || "OFFICE",
          telework_expires_at: data.user?.telework_expires_at || "",
          offices: officesArr,
          preferred_office_id: inspectedTenant?.office_id,
        };
        void recordRecentLoginAccount({
          email: logged.email || logged.username || u,
          nome: logged.nome,
          empresa: officesArr?.[0]?.officeName || "",
          role: logged.role,
        });
        markEvoSessionFreshLogin();
        onAuthenticated(logged);
        return;
      }
      if (data?.code === "ACCOUNT_TRANSFER_CONFIRM_REQUIRED") {
        setPendingTransferConfirm({
          email: String(data.transferEmail || u).trim(),
          targetCompanyName: String(data.targetCompanyName || "Nova Empresa").trim(),
        });
        setTransferProof("");
        setTransferNewPassword("");
        setError(null);
        return;
      }
      if (data?.code === "TELEWORK_PAIRING_REQUIRED") {
        setNeedsPairingCode(true);
      }
      setError(data?.error || data?.detail || "Credenciais inválidas.");
    } catch {
      setError("Não foi possível validar as credenciais no servidor central.");
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingTransferConfirm) return;
    const proof = transferProof.trim();
    if (!proof) {
      setError("Introduza a palavra-passe da empresa anterior ou o código de confirmação.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const devId = obterDeviceIdPosto();
      const isCode = proof.toUpperCase().startsWith("TR-");
      const resp = await fetch("/api/auth/transfer/confirm", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Evo-Device-Id": devId,
        },
        body: JSON.stringify({
          email: pendingTransferConfirm.email,
          previousPassword: isCode ? "" : proof,
          transferCode: isCode ? proof.toUpperCase() : "",
          newPassword: transferNewPassword.trim(),
          appCodigo,
          deviceId: devId,
        }),
      });
      const data = await resp.json().catch(() => null);
      if (resp.ok && data?.ok && data?.user) {
        const officesArr = data.offices || data.user?.offices || [];
        markEvoSessionFreshLogin();
        onAuthenticated({
          ...data.user,
          token: data.token,
          client_code: data.user?.client_code || inspectedTenant?.client_code,
          session_context: data.user?.session_context || "OFFICE",
          telework_expires_at: data.user?.telework_expires_at || "",
          offices: officesArr,
          preferred_office_id: inspectedTenant?.office_id || officesArr?.[0]?.officeId,
        });
        return;
      }
      if (resp.ok && data?.ok && data?.transferredOnly) {
        setPendingTransferConfirm(null);
        setTransferProof("");
        setTransferNewPassword("");
        setPassword("");
        setTransferSuccessMsg(
          data.warning
            ? `${data.message} ${data.warning}`
            : data.message || "Transferência concluída! Inicie sessão no escritório autorizado."
        );
        return;
      }
      setError(data?.error || data?.detail || "Não foi possível confirmar a transferência.");
    } catch {
      setError("Não foi possível comunicar com o servidor central.");
    } finally {
      setLoading(false);
    }
  };

  const isFirstAdminOnboarding = Boolean(inspectedTenant && !inspectedTenant.has_admin);

  return (
    <div className="min-h-screen bg-background text-foreground relative flex flex-col justify-between overflow-hidden font-sans select-none">
      <div className="workspace-ledger absolute inset-0 pointer-events-none" />

      <header className="h-14 flex items-center justify-between px-6 relative z-10 border-b border-border bg-card">
        <div className="flex items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-md border border-sky-300 dark:border-sky-700 bg-sky-50 dark:bg-[#0a1929] font-mono text-[11px] font-bold text-primary">
            GE
          </span>
          <span className="font-mono text-xs font-semibold tracking-tight text-foreground">
            evoGex.com · {appCodigo}
          </span>
        </div>
        <button
          type="button"
          onClick={onToggleTheme}
          title="Alternar tema Claro / Escuro"
          className="h-8 w-8 rounded-lg border border-border bg-background flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
        >
          {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 relative z-10 py-8">
        <div className="w-full max-w-[420px] bg-white dark:bg-[#0c1520] border border-border rounded-xl p-7 shadow-2xl relative before:absolute before:left-0 before:top-6 before:h-5 before:w-0.5 before:bg-primary">
          <div className="mb-5">
            <div className="flex items-center gap-1.5 font-mono text-[10px] text-primary uppercase tracking-[0.14em] mb-1">
              <ShieldCheck size={12} />
              <span>ACESSO AUTENTICADO · {appCodigo}</span>
            </div>
            <h1 className="font-sans text-xl font-light tracking-tight text-foreground">
              {appTitle}
            </h1>
            <p className="font-mono text-[11px] text-slate-600 dark:text-slate-400 mt-1">
              {appSubtitle}
            </p>
          </div>

          {inspectedTenant && (
            <div className="mb-4 p-3 rounded-lg bg-sky-50 dark:bg-[#0a1929] border border-sky-300 dark:border-sky-700 text-xs space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-sky-900 dark:text-sky-200 flex items-center gap-1.5 min-w-0 truncate">
                  <Building2 size={14} className="shrink-0" />
                  <span className="truncate">{inspectedTenant.nome_empresa}</span>
                </span>
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-[#091e1a] text-emerald-800 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-700 shrink-0">
                  {inspectedTenant.office_id || inspectedTenant.token}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-mono text-slate-700 dark:text-slate-300">
                <span className="px-1.5 py-0.5 rounded bg-white dark:bg-[#0c1520] border border-sky-200 dark:border-sky-800 font-semibold">
                  {inspectedTenant.office_name || 'Escritório Principal'}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-white dark:bg-[#0c1520] border border-sky-200 dark:border-sky-800">
                  {inspectedTenant.max_users} vagas
                </span>
                {inspectedTenant.client_code && (
                  <span className="px-1.5 py-0.5 rounded bg-white dark:bg-[#0c1520] border border-sky-200 dark:border-sky-800">
                    Conta {inspectedTenant.client_code}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-700 dark:text-slate-300">
                {isFirstAdminOnboarding
                  ? "Convite validado: defina o nome deste escritório e crie a 1.ª conta de Administrador."
                  : "Ambiente ativo: inicie sessão com o seu utilizador (o Administrador acede automaticamente a todos os escritórios)."}
              </div>
            </div>
          )}

          {transferSuccessMsg && (
            <div className="mb-4 p-3 rounded-lg bg-emerald-50 dark:bg-[#091e1a] border border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200 text-xs flex items-start gap-2">
              <ShieldCheck size={15} className="shrink-0 mt-0.5" />
              <span>{transferSuccessMsg}</span>
            </div>
          )}

          {idleLogoutNotice && !error && !transferSuccessMsg && (
            <div className="mb-4 p-3 rounded-lg bg-amber-50 dark:bg-[#241a08] border border-amber-300 dark:border-amber-700 text-amber-950 dark:text-amber-100 text-xs flex items-center gap-2">
              <Clock size={15} className="shrink-0 text-amber-700 dark:text-amber-300" />
              <span>{idleLogoutNotice}</span>
            </div>
          )}

          {error && (
            <div className="mb-4 p-3 rounded-lg bg-rose-50 dark:bg-[#2a1218] border border-rose-300 dark:border-rose-700 text-rose-800 dark:text-rose-200 text-xs flex items-center gap-2">
              <ShieldAlert size={15} className="shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {pendingTransferConfirm ? (
            <form onSubmit={handleConfirmTransfer} className="space-y-4">
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-[#241a08] border border-amber-300 dark:border-amber-700 space-y-1.5 text-xs">
                <div className="font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                  <KeyRound size={14} className="shrink-0" />
                  <span>Confirmar Mudança para {pendingTransferConfirm.targetCompanyName}</span>
                </div>
                <p className="text-[11px] text-amber-900 dark:text-amber-200">
                  Ao confirmar, a ligação e sessões na empresa antiga são encerradas de imediato e este e-mail passa para a nova empresa (modo «Só no Escritório»).
                </p>
                <div className="pt-1">
                  <span className="inline-block px-2 py-0.5 rounded bg-white dark:bg-[#0c1520] border border-amber-300 dark:border-amber-700 font-mono text-[11px] text-foreground">
                    {pendingTransferConfirm.email}
                  </span>
                </div>
              </div>

              <div>
                <label className="block font-mono text-[10px] uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
                  Palavra-passe da Empresa Anterior (ou Código TR-XXXXXX) *
                </label>
                <input
                  ref={passwordInputRef}
                  type="password"
                  required
                  autoFocus
                  value={transferProof}
                  onChange={(e) => setTransferProof(e.target.value)}
                  placeholder="Palavra-passe anterior ou código TR-..."
                  className="w-full px-3 py-2.5 rounded-lg border border-border bg-slate-50 dark:bg-[#07121c] text-xs font-mono text-foreground focus:outline-none focus:border-primary"
                />
              </div>

              <div>
                <label className="block font-mono text-[10px] uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
                  Definir Nova Palavra-passe (Opcional)
                </label>
                <input
                  type="password"
                  value={transferNewPassword}
                  onChange={(e) => setTransferNewPassword(e.target.value)}
                  placeholder="Manter a definida pelo Administrador se vazio"
                  className="w-full px-3 py-2.5 rounded-lg border border-border bg-slate-50 dark:bg-[#07121c] text-xs font-mono text-foreground focus:outline-none focus:border-primary"
                />
              </div>

              <div className="space-y-2">
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white font-medium text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <KeyRound size={14} />
                  <span>{loading ? "A transferir conta..." : "Confirmar Transferência e Entrar"}</span>
                  <ArrowRight size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPendingTransferConfirm(null);
                    setTransferProof("");
                    setTransferNewPassword("");
                    setError(null);
                  }}
                  className="w-full py-2 px-4 rounded-lg border border-border bg-white dark:bg-[#0c1520] hover:bg-slate-50 dark:hover:bg-[#132233] text-slate-700 dark:text-slate-300 font-medium text-xs cursor-pointer transition-colors"
                >
                  Voltar ao Login
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={isFirstAdminOnboarding ? handleActivateFirstAdmin : handleSubmit} className="space-y-4">
            {isFirstAdminOnboarding && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="sm:col-span-2">
                    <label className="block font-mono text-[10px] uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
                      Nome deste Escritório ({inspectedTenant?.office_id || 'Principal'})
                    </label>
                    <input
                      type="text"
                      required
                      value={firstOfficeName}
                      onChange={(e) => setFirstOfficeName(e.target.value)}
                      placeholder="Ex.: Escritório Sede / Maia"
                      className="w-full px-3 py-2.5 rounded-lg border border-border bg-slate-50 dark:bg-[#07121c] text-xs text-foreground focus:outline-none focus:border-primary"
                    />
                  </div>
                  <div>
                    <label className="block font-mono text-[10px] uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
                      NIF Escritório *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={9}
                      value={firstOfficeNif}
                      onChange={(e) => setFirstOfficeNif(e.target.value.replace(/\D/g, "").slice(0, 9))}
                      placeholder="500000000"
                      className="w-full px-3 py-2.5 rounded-lg border border-border bg-slate-50 dark:bg-[#07121c] text-xs font-mono text-foreground focus:outline-none focus:border-primary"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
                    Nome Completo do Responsável
                  </label>
                  <input
                    type="text"
                    required
                    value={firstAdminNome}
                    onChange={(e) => setFirstAdminNome(e.target.value)}
                    placeholder="Ex.: Dr. Henrique Azevedo"
                    className="w-full px-3 py-2.5 rounded-lg border border-border bg-slate-50 dark:bg-[#07121c] text-xs text-foreground focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
                    E-mail Único de Login *
                  </label>
                  <div className="relative">
                    <Mail size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="email"
                      required
                      value={firstAdminEmail}
                      onChange={(e) => setFirstAdminEmail(e.target.value)}
                      placeholder="nome@empresa.pt"
                      className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-border bg-slate-50 dark:bg-[#07121c] text-xs font-mono text-foreground focus:outline-none focus:border-primary"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
                    Telemóvel / WhatsApp Direto *
                  </label>
                  <div className="relative">
                    <Phone size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="tel"
                      required
                      value={firstAdminTelefone}
                      onChange={(e) => setFirstAdminTelefone(e.target.value)}
                      placeholder="+351 912 345 678"
                      className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-border bg-slate-50 dark:bg-[#07121c] text-xs font-mono text-foreground focus:outline-none focus:border-primary"
                    />
                  </div>
                  <p className="mt-1 font-mono text-[10px] text-slate-600 dark:text-slate-400">
                    Contacto rápido para apoio técnico e avisos importantes via WhatsApp/E-mail.
                  </p>
                </div>
                {onboardingTransferNeeded && (
                  <div className="p-3 rounded-lg bg-amber-50 dark:bg-[#241a08] border border-amber-300 dark:border-amber-700 space-y-1.5">
                    <label className="flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-amber-900 dark:text-amber-200">
                      <KeyRound size={13} />
                      <span>Palavra-passe da Empresa Anterior (ou Código) *</span>
                    </label>
                    <input
                      type="password"
                      required
                      value={onboardingTransferProof}
                      onChange={(e) => setOnboardingTransferProof(e.target.value)}
                      placeholder="Palavra-passe anterior para desligar vínculo antigo"
                      className="w-full px-3 py-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-[#0c1520] text-xs font-mono text-foreground focus:outline-none focus:border-primary"
                    />
                    <p className="font-mono text-[10px] text-amber-900 dark:text-amber-200">
                      Confirma a titularidade do e-mail e encerra imediatamente a ligação à empresa anterior.
                    </p>
                  </div>
                )}
              </>
            )}

            {!isFirstAdminOnboarding && (
              <div ref={accountsDropdownRef}>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-slate-700 dark:text-slate-300">
                    E-mail de Acesso
                  </label>
                  {recentAccounts.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setIsAccountsOpen((prev) => !prev)}
                      className="text-[10px] font-mono text-primary hover:underline flex items-center gap-1 cursor-pointer select-none"
                    >
                      <span>Contas ({recentAccounts.length})</span>
                      <ChevronDown
                        size={11}
                        className={`transition-transform duration-150 ${isAccountsOpen ? "rotate-180" : ""}`}
                      />
                    </button>
                  )}
                </div>
                <div className="relative">
                  <User
                    size={14}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                  />
                  <input
                    type="text"
                    required
                    autoFocus
                    autoComplete="username"
                    list="evogex-recent-accounts-efatura"
                    value={username}
                    onFocus={() => {
                      if (recentAccounts.length > 0) setIsAccountsOpen(true);
                    }}
                    onClick={() => {
                      if (recentAccounts.length > 0) setIsAccountsOpen(true);
                    }}
                    onChange={(e) => {
                      setUsername(e.target.value);
                      if (recentAccounts.length > 0) setIsAccountsOpen(true);
                    }}
                    placeholder="email@escritorio.pt"
                    className={`w-full pl-9 ${recentAccounts.length > 0 ? "pr-9" : "pr-3"} py-2.5 rounded-lg border border-border bg-slate-50 dark:bg-[#07121c] text-xs font-mono text-foreground focus:outline-none focus:border-primary`}
                  />
                  {recentAccounts.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setIsAccountsOpen((prev) => !prev)}
                      title="Selecionar utilizador recente"
                      aria-label="Selecionar utilizador recente"
                      className="absolute inset-y-0 right-0 pr-2.5 flex items-center text-slate-500 hover:text-foreground cursor-pointer"
                    >
                      <ChevronDown
                        size={14}
                        className={`transition-transform duration-150 ${isAccountsOpen ? "rotate-180 text-primary" : ""}`}
                      />
                    </button>
                  )}
                  <datalist id="evogex-recent-accounts-efatura">
                    {recentAccounts.map((acc) => (
                      <option key={acc.email} value={acc.email}>
                        {acc.nome ? `${acc.nome} — ${acc.email}` : acc.email}
                      </option>
                    ))}
                  </datalist>

                  {isAccountsOpen && filteredAccounts.length > 0 && (
                    <div className="absolute left-0 right-0 top-full mt-1.5 bg-white dark:bg-[#0c1520] border border-border rounded-xl shadow-2xl z-30 py-1 max-h-60 overflow-y-auto divide-y divide-border">
                      <div className="px-3 py-1.5 text-[9.5px] font-mono uppercase tracking-wider text-slate-600 dark:text-slate-300 font-semibold bg-slate-50 dark:bg-[#0f1b29]">
                        Contas usadas neste computador
                      </div>
                      {filteredAccounts.map((acc) => {
                        const isSelected = username.trim().toLowerCase() === acc.email.toLowerCase();
                        const initials = (acc.nome || acc.email).slice(0, 2).toUpperCase();
                        return (
                          <div
                            key={acc.email}
                            className={`flex items-center justify-between gap-2 px-3 py-2 transition-colors ${
                              isSelected
                                ? "bg-sky-50 dark:bg-[#0a1929] border-l-2 border-primary"
                                : "hover:bg-slate-100 dark:hover:bg-[#132233]"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => handleSelectAccount(acc.email)}
                              className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
                            >
                              <div className="h-7 w-7 rounded-full bg-sky-50 dark:bg-[#0a1929] border border-sky-300 dark:border-sky-700 flex items-center justify-center text-[10px] font-bold text-primary font-mono shrink-0">
                                {initials}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="text-xs font-medium text-foreground truncate">
                                  {acc.nome || acc.email}
                                </div>
                                <div className="text-[10.5px] font-mono text-slate-600 dark:text-slate-300 truncate">
                                  {acc.email}
                                  {acc.empresa ? ` · ${acc.empresa}` : ""}
                                </div>
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => void handleForgetAccount(e, acc.email)}
                              title="Remover conta da lista rápida"
                              aria-label={`Remover ${acc.email}`}
                              className="p-1 rounded text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer shrink-0"
                            >
                              <X size={12} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {!isFirstAdminOnboarding && needsPairingCode && (
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-[#241a08] border border-amber-300 dark:border-amber-700 space-y-1.5">
                <label className="flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-amber-900 dark:text-amber-200">
                  <Laptop size={13} />
                  <span>Código Único do Portátil de Casa *</span>
                </label>
                <input
                  type="text"
                  required
                  value={pairingCode}
                  onChange={(e) => setPairingCode(e.target.value.toUpperCase())}
                  placeholder="TW-XXXXXX"
                  className="w-full px-3 py-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-[#0c1520] text-xs font-mono font-bold tracking-wider text-foreground focus:outline-none focus:border-primary"
                />
                <p className="font-mono text-[10px] text-amber-900 dark:text-amber-200">
                  Este código vincula apenas este equipamento à sua rede de casa.
                </p>
              </div>
            )}

            <div>
              <label className="block font-mono text-[10px] uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
                Palavra-passe
              </label>
              <div className="relative">
                <Lock
                  size={14}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  ref={passwordInputRef}
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-border bg-slate-50 dark:bg-[#07121c] text-xs font-mono text-foreground focus:outline-none focus:border-primary"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white font-medium text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
            >
              {isFirstAdminOnboarding ? <KeyRound size={14} /> : null}
              <span>
                {loading
                  ? "A validar..."
                  : isFirstAdminOnboarding
                  ? "Ativar Ambiente e Criar Administrador"
                  : "Iniciar Sessão Segura"}
              </span>
              <ArrowRight size={14} />
            </button>
            {isFirstAdminOnboarding && (
              <button
                type="button"
                onClick={() => {
                  setInspectedTenant(null);
                  setInviteToken("");
                  setError(null);
                }}
                className="w-full py-1.5 text-[11px] font-mono text-slate-600 dark:text-slate-400 hover:text-foreground cursor-pointer"
              >
                Voltar ao login normal
              </button>
            )}
          </form>
          )}

          {!pendingTransferConfirm && !isFirstAdminOnboarding && (
            <div className="mt-4 space-y-3">
              {!showManualTokenBox ? (
                <button
                  type="button"
                  onClick={() => {
                    setShowManualTokenBox(true);
                    setError(null);
                  }}
                  className="w-full py-2 px-3 rounded-lg border border-border bg-slate-50 dark:bg-[#081019] hover:border-primary text-[11px] font-mono text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <KeyRound size={13} className="text-primary" />
                  <span>Tem um token de ativação? Ativar acesso</span>
                </button>
              ) : (
                <div className="p-3 rounded-lg border border-sky-300 dark:border-sky-700 bg-sky-50 dark:bg-[#0a1929] space-y-2">
                  <label className="block text-[10px] font-mono font-semibold uppercase tracking-wider text-sky-900 dark:text-sky-200">
                    Token de Ativação
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={manualTokenInput}
                      onChange={(e) => setManualTokenInput(e.target.value.toUpperCase())}
                      placeholder="GXL-XXXX-XXXX"
                      className="flex-1 h-8 px-2.5 rounded border border-border bg-white dark:bg-[#0c1520] text-xs font-mono text-foreground focus:outline-none focus:border-primary"
                    />
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => void inspectActivationToken(manualTokenInput)}
                      className="h-8 px-3 rounded bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                    >
                      Validar
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowManualTokenBox(false)}
                    className="text-[10px] font-mono text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
                  >
                    Cancelar
                  </button>
                </div>
              )}
              <p className="text-center font-mono text-[10px] text-slate-600 dark:text-slate-400">
                Para aceder à aplicação é obrigatório iniciar sessão ou ativar um token válido.
              </p>
            </div>
          )}
        </div>
      </main>

      <footer className="h-10 px-6 flex items-center justify-between text-[10px] font-mono text-slate-600 dark:text-slate-400 border-t border-border bg-card relative z-10">
        <span>Ecossistema Gexcel EVO · Zero-Storage Cloud</span>
        <span>Proteção Perimetral Ativa</span>
      </footer>
    </div>
  );
};
