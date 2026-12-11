import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

interface EvoVirtualPointerContextValue {
  active: boolean;
  toggle: () => void;
  setActive: (next: boolean) => void;
}

const EvoVirtualPointerContext = createContext<EvoVirtualPointerContextValue>({
  active: false,
  toggle: () => {},
  setActive: () => {},
});

export function useEvoVirtualPointer(): EvoVirtualPointerContextValue {
  return useContext(EvoVirtualPointerContext);
}

export function EvoVirtualPointerProvider({ children }: { children: ReactNode }) {
  // Apenas em memória de sessão: reinicia sempre desligado ao fechar ou atualizar.
  const [active, setActiveState] = useState(false);
  const [statusNotice, setStatusNotice] = useState<"on" | "off" | null>(null);

  const cursorRef = useRef<HTMLDivElement | null>(null);
  const haloRef = useRef<HTMLDivElement | null>(null);
  const rippleLayerRef = useRef<HTMLDivElement | null>(null);
  const lastPosRef = useRef({ x: -100, y: -100, visible: false });
  const noticeTimerRef = useRef<number | null>(null);
  const rippleTimersRef = useRef<Set<number>>(new Set());

  const showNotice = useCallback((state: "on" | "off") => {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    setStatusNotice(state);
    noticeTimerRef.current = window.setTimeout(() => {
      setStatusNotice(null);
      noticeTimerRef.current = null;
    }, 2200);
  }, []);

  const setActive = useCallback(
    (next: boolean) => {
      setActiveState((prev) => {
        if (prev === next) return prev;
        showNotice(next ? "on" : "off");
        return next;
      });
    },
    [showNotice]
  );

  const toggle = useCallback(() => {
    setActiveState((prev) => {
      const next = !prev;
      showNotice(next ? "on" : "off");
      return next;
    });
  }, [showNotice]);

  // Guarda a última posição do rato mesmo com o ponteiro desligado,
  // para aparecer logo no ponto exato ao ativar com Alt + P.
  useEffect(() => {
    const handlePassiveMove = (e: PointerEvent) => {
      lastPosRef.current = { x: e.clientX, y: e.clientY, visible: true };
    };
    window.addEventListener("pointermove", handlePassiveMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", handlePassiveMove);
    };
  }, []);

  // Atalho global Alt + P (ignora Ctrl+Alt / AltGr em teclados PT).
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.repeat &&
        (e.code === "KeyP" || e.key.toLowerCase() === "p")
      ) {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [toggle]);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  // Rastreio zero-lag diretamente via refs (sem re-renders no movimento).
  useEffect(() => {
    if (!active) {
      if (rippleLayerRef.current) {
        rippleLayerRef.current.innerHTML = "";
      }
      for (const timerId of rippleTimersRef.current) {
        window.clearTimeout(timerId);
      }
      rippleTimersRef.current.clear();
      return;
    }

    const cursorEl = cursorRef.current;
    if (cursorEl && lastPosRef.current.visible) {
      cursorEl.style.transform = `translate3d(${lastPosRef.current.x}px, ${lastPosRef.current.y}px, 0)`;
      cursorEl.style.opacity = "1";
    }

    const updatePosition = (x: number, y: number) => {
      lastPosRef.current = { x, y, visible: true };
      const el = cursorRef.current;
      if (el) {
        el.style.transform = `translate3d(${x}px, ${y}px, 0)`;
        el.style.opacity = "1";
      }
    };

    const hideCursor = () => {
      lastPosRef.current.visible = false;
      const el = cursorRef.current;
      if (el) {
        el.style.opacity = "0";
      }
      if (haloRef.current) {
        haloRef.current.style.transform = "scale(1)";
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      updatePosition(e.clientX, e.clientY);
    };

    const handlePointerDown = (e: PointerEvent) => {
      updatePosition(e.clientX, e.clientY);
      if (haloRef.current) {
        haloRef.current.style.transform = "scale(0.68)";
      }
      const layer = rippleLayerRef.current;
      if (!layer) return;

      const ripple = document.createElement("div");
      ripple.className =
        e.button === 2 ? "evo-pointer-ripple-right" : "evo-pointer-ripple";
      ripple.style.left = `${e.clientX}px`;
      ripple.style.top = `${e.clientY}px`;
      layer.appendChild(ripple);

      const timerId = window.setTimeout(() => {
        ripple.remove();
        rippleTimersRef.current.delete(timerId);
      }, 460);
      rippleTimersRef.current.add(timerId);
    };

    const handlePointerUpOrCancel = () => {
      if (haloRef.current) {
        haloRef.current.style.transform = "scale(1)";
      }
    };

    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    window.addEventListener("pointerdown", handlePointerDown, { passive: true });
    window.addEventListener("pointerup", handlePointerUpOrCancel, { passive: true });
    window.addEventListener("pointercancel", handlePointerUpOrCancel, {
      passive: true,
    });
    window.addEventListener("blur", hideCursor);
    document.addEventListener("mouseleave", hideCursor);

    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("pointerup", handlePointerUpOrCancel);
      window.removeEventListener("pointercancel", handlePointerUpOrCancel);
      window.removeEventListener("blur", hideCursor);
      document.removeEventListener("mouseleave", hideCursor);
      if (rippleLayerRef.current) {
        rippleLayerRef.current.innerHTML = "";
      }
      for (const timerId of rippleTimersRef.current) {
        window.clearTimeout(timerId);
      }
      rippleTimersRef.current.clear();
    };
  }, [active]);

  const portalContent =
    typeof document !== "undefined"
      ? createPortal(
          <>
            {active && (
              <div
                aria-hidden="true"
                style={{
                  position: "fixed",
                  inset: 0,
                  pointerEvents: "none",
                  zIndex: 2147483647,
                  overflow: "hidden",
                }}
              >
                <div
                  ref={rippleLayerRef}
                  style={{
                    position: "fixed",
                    inset: 0,
                    pointerEvents: "none",
                  }}
                />
                <div
                  ref={cursorRef}
                  style={{
                    position: "fixed",
                    top: 0,
                    left: 0,
                    width: 0,
                    height: 0,
                    pointerEvents: "none",
                    opacity: 0,
                    transform: "translate3d(-100px, -100px, 0)",
                    transition: "opacity 100ms ease-out",
                    willChange: "transform",
                  }}
                >
                  <div
                    ref={haloRef}
                    style={{
                      position: "absolute",
                      left: "-20px",
                      top: "-20px",
                      width: "40px",
                      height: "40px",
                      borderRadius: "9999px",
                      border: "2px solid #f59e0b",
                      background: "rgba(245, 158, 11, 0.18)",
                      boxShadow: "0 0 10px rgba(245, 158, 11, 0.35)",
                      transition: "transform 110ms ease-out",
                    }}
                  />
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    style={{
                      position: "absolute",
                      left: "-3px",
                      top: "-3px",
                      width: "32px",
                      height: "32px",
                      filter: "drop-shadow(0 2px 4px rgba(0, 0, 0, 0.65))",
                    }}
                  >
                    <path
                      d="M2.2 2.2L9.4 20.8L12.7 13.4L20.4 10.1L2.2 2.2Z"
                      fill="#fbbf24"
                      stroke="#0f172a"
                      strokeWidth="1.9"
                      strokeLinejoin="round"
                    />
                  </svg>
                </div>
              </div>
            )}

            {statusNotice && (
              <div
                role="status"
                aria-live="polite"
                className={`fixed bottom-4 left-1/2 -translate-x-1/2 z-[2147483645] pointer-events-none rounded-full px-4 py-1.5 text-[11px] font-mono font-semibold shadow-lg flex items-center gap-2 ${
                  statusNotice === "on"
                    ? "bg-amber-50 dark:bg-[#352811] border border-amber-500 text-amber-950 dark:text-amber-100"
                    : "bg-white dark:bg-[#222733] border border-border text-foreground"
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    statusNotice === "on"
                      ? "bg-amber-500"
                      : "bg-slate-400 dark:bg-slate-500"
                  }`}
                />
                <span>
                  {statusNotice === "on"
                    ? "Modo Ponteiro ativo · Alt + P para desligar"
                    : "Modo Ponteiro desligado"}
                </span>
              </div>
            )}
          </>,
          document.body
        )
      : null;

  return (
    <EvoVirtualPointerContext.Provider value={{ active, toggle, setActive }}>
      {children}
      {portalContent}
    </EvoVirtualPointerContext.Provider>
  );
}
