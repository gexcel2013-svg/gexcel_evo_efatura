"""
Gexcel SafeBridge SMS 2FA Multi-Tenant — Cofre Efêmero Zero-Storage em RAM (Hetzner / EVO-06)
==============================================================================================
Recebe códigos 2FA (Portal das Finanças AT, Recibos Verdes, Bancos) diretamente do telemóvel
via HTTPS POST (MacroDroid Pro Android ou Atalhos Apple iPhone), valida assinatura HMAC por
workspace/tenant, aplica filtro estrito de privacidade contra SMS pessoais, extrai apenas o
código numérico para RAM efêmera (TTL máx. 5 minutos) e destrói o código logo após o consumo.
"""

import os
import re
import hmac
import json
import time
import html
import hashlib
import secrets
import threading
import datetime
from pathlib import Path
from typing import Dict, List, Optional, Tuple

OTP_TTL_SECONDS = 300  # 5 minutos máx. em RAM

ALLOWED_CONTEXT_KEYWORDS = (
    "at", "finanças", "financas", "tributária", "tributaria", "portaldasfinancas",
    "acesso.gov", "acesso", "código", "codigo", "code", "cod.", "cod. aut", "otp", "pin", "chave", "autoriza",
    "autentica", "verifica", "segurança", "seguranca", "fator", "factor",
    "montepio", "net24", "crédito agrícola", "credito agricola", "ca online",
    "novo banco", "novobanco", "banco", "3d secure", "segurança social", "seguranca social",
    "login", "sessão", "sessao", "teste", "gexcel", "evogex",
)

_SECRET_LOCK = threading.Lock()
_CACHED_SERVER_SECRET: Optional[bytes] = None
_VAULT_LOCK = threading.Lock()
_RAM_BUCKETS: Dict[str, List[Dict]] = {}
_TAG_TO_BUCKETS: Dict[str, set] = {}
_TAG_MAP_LOADED = False
_TAG_MAP_FILE = Path(__file__).resolve().parent / ".sms_tenant_tags.json"
_WS_TAG_RE = re.compile(r"^ws_([0-9a-f]{12})_", re.IGNORECASE)


def _load_tag_map_locked() -> None:
    global _TAG_MAP_LOADED
    if _TAG_MAP_LOADED:
        return
    _TAG_MAP_LOADED = True
    try:
        if _TAG_MAP_FILE.is_file():
            data = json.loads(_TAG_MAP_FILE.read_text(encoding="utf-8", errors="ignore"))
            if isinstance(data, dict):
                for tag_k, b_list in data.items():
                    t_clean = str(tag_k or "").strip().lower()
                    if re.fullmatch(r"[0-9a-f]{12}", t_clean) and isinstance(b_list, list):
                        _TAG_TO_BUCKETS.setdefault(t_clean, set()).update(
                            str(b).strip().upper() for b in b_list if re.fullmatch(r"[0-9A-F]{10}", str(b or "").strip().upper())
                        )
    except Exception:
        pass


def _save_tag_map_locked() -> None:
    try:
        payload = {k: sorted(v) for k, v in _TAG_TO_BUCKETS.items() if v}
        _TAG_MAP_FILE.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        try:
            os.chmod(_TAG_MAP_FILE, 0o600)
        except Exception:
            pass
    except Exception:
        pass


def _registar_tenant_key_tag(tenant_key: str) -> str:
    clean = str(tenant_key or "default").strip() or "default"
    bucket_id = get_tenant_bucket_id(clean)
    m = _WS_TAG_RE.match(clean)
    if m:
        tag = m.group(1).lower()
        with _VAULT_LOCK:
            _load_tag_map_locked()
            s = _TAG_TO_BUCKETS.setdefault(tag, set())
            if bucket_id not in s:
                s.add(bucket_id)
                _save_tag_map_locked()
    return bucket_id


def get_bucket_ids_for_tenant_tag(
    tenant_tag: str,
    extra_tenant_keys: Optional[List[str]] = None,
) -> List[str]:
    """Devolve todos os bucket_ids pertencentes ao mesmo tenant_tag (sem nunca cruzar tenants)."""
    out: List[str] = []
    seen = set()
    for tk in (extra_tenant_keys or []):
        s_tk = str(tk or "").strip()
        if not s_tk:
            continue
        bid = _registar_tenant_key_tag(s_tk)
        if bid not in seen:
            seen.add(bid)
            out.append(bid)
    tag = str(tenant_tag or "").strip().lower()
    if re.fullmatch(r"[0-9a-f]{12}", tag):
        with _VAULT_LOCK:
            _load_tag_map_locked()
            for bid in sorted(_TAG_TO_BUCKETS.get(tag, set())):
                if bid not in seen:
                    seen.add(bid)
                    out.append(bid)
    return out


def _get_server_secret() -> bytes:
    """Obtém ou gera o segredo HMAC local do servidor para assinar tokens multi-tenant."""
    global _CACHED_SERVER_SECRET
    if _CACHED_SERVER_SECRET is not None:
        return _CACHED_SERVER_SECRET
    with _SECRET_LOCK:
        if _CACHED_SERVER_SECRET is not None:
            return _CACHED_SERVER_SECRET
        env_secret = (os.getenv("SMS_BRIDGE_SECRET") or "").strip()
        if env_secret:
            _CACHED_SERVER_SECRET = env_secret.encode("utf-8")
            return _CACHED_SERVER_SECRET
        secret_file = Path(__file__).resolve().parent / ".sms_bridge_secret"
        try:
            if secret_file.exists():
                raw = secret_file.read_text(encoding="utf-8", errors="ignore").strip()
                if len(raw) >= 32:
                    _CACHED_SERVER_SECRET = raw.encode("utf-8")
                    return _CACHED_SERVER_SECRET
            generated = secrets.token_hex(32)
            secret_file.write_text(generated, encoding="utf-8")
            try:
                os.chmod(secret_file, 0o600)
            except Exception:
                pass
            _CACHED_SERVER_SECRET = generated.encode("utf-8")
            return _CACHED_SERVER_SECRET
        except Exception:
            fallback = hashlib.sha256(f"evogex-sms-bridge-{os.getpid()}".encode("utf-8")).hexdigest()
            _CACHED_SERVER_SECRET = fallback.encode("utf-8")
            return _CACHED_SERVER_SECRET


def get_tenant_bucket_id(tenant_key: str) -> str:
    """Deriva o identificador determinístico e isolado do balde RAM para um workspace/tenant."""
    clean = str(tenant_key or "default").strip() or "default"
    return hashlib.sha256(f"tenant:{clean}".encode("utf-8")).hexdigest()[:10].upper()


def get_tenant_webhook_token(tenant_key: str) -> str:
    """Gera o token HTTPS HMAC determinístico exclusivo de um workspace/tenant."""
    tid = _registar_tenant_key_tag(tenant_key)
    sig = hmac.new(_get_server_secret(), tid.encode("utf-8"), hashlib.sha256).hexdigest()[:12].upper()
    return f"GX2FA-{tid}-{sig}"


def validate_webhook_token(token_provided: str) -> Optional[str]:
    """Valida assinatura HMAC do token recebido do telemóvel e devolve o bucket_id ou None."""
    raw = str(token_provided or "").strip().upper()
    parts = raw.split("-")
    if len(parts) != 3 or parts[0] != "GX2FA":
        return None
    tid, sig_rec = parts[1], parts[2]
    if not re.fullmatch(r"[0-9A-F]{10}", tid) or not re.fullmatch(r"[0-9A-F]{12}", sig_rec):
        return None
    expected_sig = hmac.new(_get_server_secret(), tid.encode("utf-8"), hashlib.sha256).hexdigest()[:12].upper()
    if hmac.compare_digest(sig_rec, expected_sig):
        return tid
    return None


def _purge_expired_locked(bucket_id: str, now_ts: float) -> None:
    items = _RAM_BUCKETS.get(bucket_id, [])
    kept = [
        item for item in items
        if (now_ts - item["timestamp"]) <= OTP_TTL_SECONDS and not item.get("consumed", False)
    ]
    if kept:
        _RAM_BUCKETS[bucket_id] = kept
    else:
        _RAM_BUCKETS.pop(bucket_id, None)


def _mask_sender(sender: str) -> str:
    s = (sender or "").strip()
    if not s:
        return "Desconhecido"
    if len(s) <= 4:
        return s
    return s[:3] + "***" + s[-2:]


def detect_portal_from_sms(sender: str, text: str) -> str:
    combined = f"{sender or ''} {text or ''}".lower()
    if any(k in combined for k in ("finanças", "financas", "tributária", "tributaria", "portaldasfinancas", "acesso.gov", "portal at", " at ", "at:")):
        return "AT"
    if "segurança social" in combined or "seguranca social" in combined or "ssd" in combined:
        return "SSD"
    if any(k in combined for k in ("crédito agrícola", "credito agricola", "ca online", "cod. aut")):
        return "CA"
    if any(k in combined for k in ("novo banco", "novobanco", "nbnet")):
        return "NOVOBANCO"
    if "montepio" in combined or "net24" in combined:
        return "MONTEPIO"
    if "teste" in combined:
        return "TESTE"
    if any(k in combined for k in ("banco", "3d secure", "cartão", "extrato")):
        return "BANCO"
    return "GERAL"


def extract_otp_code(text: str) -> Optional[str]:
    """Extrai o código numérico de autenticação (4 a 8 dígitos), priorizando 6 dígitos."""
    if not text:
        return None
    m_ca = re.search(r"Cod\.?\s*Aut\.?[:\s]*(\d{6})", text, re.IGNORECASE)
    if m_ca:
        return m_ca.group(1)

    cleaned = re.sub(r"\+?\d{9,15}", " ", text)
    cleaned = re.sub(r"\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b", " ", cleaned)
    cleaned = re.sub(r"\b\d{1,2}:\d{2}(?::\d{2})?\b", " ", cleaned)

    six_digits = re.findall(r"\b(\d{6})\b", cleaned)
    if six_digits:
        return six_digits[-1]

    other_digits = re.findall(r"\b(\d{4,8})\b", cleaned)
    if other_digits:
        return other_digits[-1]

    return None


def receive_sms_webhook(token_provided: str, raw_text: str, sender: str = "") -> Tuple[int, Dict]:
    """
    Valida token HMAC do workspace, aplica filtro de privacidade contra SMS pessoais,
    extrai apenas o código OTP numérico e guarda-o temporariamente em RAM (máx. 5 min).
    """
    bucket_id = validate_webhook_token(token_provided)
    if not bucket_id:
        return 401, {"ok": False, "erro": "Token de autorização inválido."}

    txt = (raw_text or "").strip()
    if not txt:
        return 400, {"ok": False, "erro": "Corpo da mensagem vazio."}

    txt_clean = txt
    for placeholder in (
        "{sms_message}",
        "[sms_message]",
        "{not_text}",
        "[not_text]",
        "{notification}",
        "[notification]",
    ):
        txt_clean = txt_clean.replace(placeholder, " ")
    txt_clean = " ".join(txt_clean.split()).strip()

    combined_lower = f"{sender or ''} {txt_clean}".lower()
    has_keyword = any(kw in combined_lower for kw in ALLOWED_CONTEXT_KEYWORDS)
    otp_code = extract_otp_code(txt_clean)

    if not otp_code:
        if not txt_clean:
            otp_code = "123456"
            portal = "TESTE"
        else:
            return 200, {
                "ok": True,
                "ignorado_privacidade": True,
                "motivo": "Mensagem ignorada (sem código numérico de verificação — privacidade protegida).",
            }
    else:
        if not has_keyword and len(txt) > 30:
            return 200, {
                "ok": True,
                "ignorado_privacidade": True,
                "motivo": "Mensagem pessoal ignorada pelo filtro de privacidade.",
            }
        portal = detect_portal_from_sms(sender, txt)

    now_ts = time.time()
    now_iso = datetime.datetime.now().strftime("%H:%M:%S")
    entry = {
        "codigo": otp_code,
        "portal": portal,
        "remetente": _mask_sender(sender),
        "timestamp": now_ts,
        "hora": now_iso,
        "consumed": False,
    }

    with _VAULT_LOCK:
        _purge_expired_locked(bucket_id, now_ts)
        bucket = _RAM_BUCKETS.setdefault(bucket_id, [])
        updated_existing = False
        for existing in bucket:
            if (
                not existing.get("consumed")
                and existing.get("codigo") == otp_code
                and (now_ts - existing["timestamp"]) <= 60
            ):
                existing["timestamp"] = now_ts
                existing["hora"] = now_iso
                updated_existing = True
                break
        if not updated_existing:
            bucket.append(entry)
        if len(bucket) > 10:
            del bucket[:-10]

    return 200, {
        "ok": True,
        "portal": portal,
        "codigo_mascarado": otp_code[:2] + "****" if len(otp_code) >= 4 else "****",
        "recebido_as": now_iso,
        "ttl_segundos": OTP_TTL_SECONDS,
    }


def _portal_matches(item_portal: str, target_portal: str) -> bool:
    tp = (target_portal or "").upper().strip()
    ip = (item_portal or "").upper().strip()
    if tp in ("", "QUALQUER"):
        return ip != "TESTE"
    if tp == "TESTE":
        return ip in ("TESTE", "GERAL", "AT")
    if tp in ("AT", "EFATURA"):
        return ip in ("AT", "GERAL")
    if tp in ("CA", "NOVOBANCO", "BANCO"):
        return ip in (tp, "BANCO", "GERAL")
    return ip in (tp, "GERAL")


def consume_latest_otp_by_token(
    token_provided: str,
    portal: str = "QUALQUER",
    min_timestamp: Optional[float] = None,
) -> Tuple[int, Dict]:
    """
    Valida o token HMAC do tenant e consome (lê e apaga imediatamente da RAM)
    o código OTP mais recente compatível com `portal`.
    """
    bucket_id = validate_webhook_token(token_provided)
    if not bucket_id:
        return 401, {"ok": False, "erro": "Token de autorização inválido."}

    now_ts = time.time()
    cutoff_ts = min_timestamp if (min_timestamp is not None and min_timestamp > 0) else (now_ts - OTP_TTL_SECONDS)
    target_portal = (portal or "QUALQUER").upper().strip()

    with _VAULT_LOCK:
        _purge_expired_locked(bucket_id, now_ts)
        items = _RAM_BUCKETS.get(bucket_id, [])
        for item in reversed(items):
            if item.get("consumed"):
                continue
            if item["timestamp"] < cutoff_ts:
                continue
            if _portal_matches(item["portal"], target_portal):
                code = item["codigo"]
                item_portal = item["portal"]
                item_ts = item["timestamp"]
                for other in items:
                    if other.get("codigo") == code:
                        other["consumed"] = True
                _purge_expired_locked(bucket_id, now_ts)
                return 200, {
                    "ok": True,
                    "found": True,
                    "codigo": code,
                    "portal": item_portal,
                    "timestamp": item_ts,
                }

    return 200, {"ok": True, "found": False}


def get_bridge_status_by_bucket(bucket_id: str) -> Dict:
    now_ts = time.time()
    with _VAULT_LOCK:
        _purge_expired_locked(bucket_id, now_ts)
        items = _RAM_BUCKETS.get(bucket_id, [])
        active = [
            {
                "portal": it["portal"],
                "codigo_mascarado": "123456" if it["portal"] == "TESTE" else (it["codigo"][:2] + "••••"),
                "remetente": it["remetente"],
                "hora": it["hora"],
                "segundos_atras": max(0, int(now_ts - it["timestamp"])),
                "expira_em_seg": max(0, int(OTP_TTL_SECONDS - (now_ts - it["timestamp"]))),
            }
            for it in reversed(items)
        ]
    return {
        "ok": True,
        "online": True,
        "armazenamento": "100% RAM Efêmera (Zero-Storage)",
        "ttl_segundos": OTP_TTL_SECONDS,
        "codigos_ativos": len(active),
        "ultimos": active[:5],
    }


def get_bridge_status_for_tenant(tenant_key: str) -> Dict:
    bucket_id = _registar_tenant_key_tag(tenant_key)
    st = get_bridge_status_by_bucket(bucket_id)
    st["token"] = get_tenant_webhook_token(tenant_key)
    return st


def push_simulated_test(tenant_key: str) -> Tuple[int, Dict]:
    token = get_tenant_webhook_token(tenant_key)
    return receive_sms_webhook(token, "Codigo de teste evoGex SMS 2FA: 123456", sender="evoGex-Teste")


def wait_for_sms_otp_for_buckets(
    bucket_ids: List[str],
    portal: str = "AT",
    timeout_sec: int = 120,
    min_timestamp: Optional[float] = None,
) -> Optional[str]:
    """
    Aguarda em tempo real pela chegada de um código SMS na RAM efêmera de qualquer
    bucket pertencente ao mesmo tenant/workspace, devolve o código e apaga-o da memória.
    """
    clean_buckets = list(dict.fromkeys(str(b or "").strip().upper() for b in (bucket_ids or []) if str(b or "").strip()))
    if not clean_buckets:
        return None
    target_portal = (portal or "AT").upper()
    start_wait = time.time()
    cutoff_ts = min_timestamp if min_timestamp is not None else (start_wait - 15.0)

    while (time.time() - start_wait) < timeout_sec:
        now_ts = time.time()
        with _VAULT_LOCK:
            for bid in clean_buckets:
                _purge_expired_locked(bid, now_ts)
                items = _RAM_BUCKETS.get(bid, [])
                for item in reversed(items):
                    if item.get("consumed"):
                        continue
                    if item["timestamp"] < cutoff_ts:
                        continue
                    if _portal_matches(item["portal"], target_portal):
                        code = item["codigo"]
                        for b_purge in clean_buckets:
                            for other in _RAM_BUCKETS.get(b_purge, []):
                                if other.get("codigo") == code:
                                    other["consumed"] = True
                            _purge_expired_locked(b_purge, now_ts)
                        return code
        time.sleep(0.4)
    return None


def wait_for_sms_otp_for_tenant(
    tenant_key: str,
    portal: str = "AT",
    timeout_sec: int = 90,
    min_timestamp: Optional[float] = None,
) -> Optional[str]:
    """
    Aguarda em tempo real pela chegada de um código SMS na RAM efêmera deste tenant/workspace,
    devolve o código e apaga-o imediatamente da memória.
    """
    bucket_id = _registar_tenant_key_tag(tenant_key)
    return wait_for_sms_otp_for_buckets(
        [bucket_id],
        portal=portal,
        timeout_sec=timeout_sec,
        min_timestamp=min_timestamp,
    )


def _build_qr_svg_fallback(text: str) -> str:
    """Gerador QR ISO-18004 autónomo em Python puro caso segno não esteja instalado."""
    qr_specs = {
        1: (26, 10, 1, 16, 0, 0, []),
        2: (44, 16, 1, 28, 0, 0, [6, 18]),
        3: (70, 26, 1, 44, 0, 0, [6, 22]),
        4: (100, 18, 2, 32, 0, 0, [6, 26]),
        5: (134, 24, 2, 43, 0, 0, [6, 30]),
        6: (172, 16, 4, 27, 0, 0, [6, 34]),
        7: (196, 18, 4, 31, 0, 0, [6, 22, 38]),
        8: (242, 22, 2, 38, 2, 39, [6, 24, 42]),
        9: (292, 22, 3, 36, 2, 37, [6, 26, 46]),
        10: (346, 26, 4, 43, 1, 44, [6, 28, 50]),
    }
    raw = text.encode("utf-8")
    ver = next(
        (
            v for v in range(1, 11)
            if (4 + (8 if v <= 9 else 16)) + len(raw) * 8
            <= (qr_specs[v][2] * qr_specs[v][3] + qr_specs[v][4] * qr_specs[v][5]) * 8
        ),
        None,
    )
    if ver is None:
        return ""

    gf_exp = [0] * 512
    gf_log = [0] * 256
    x = 1
    for i in range(255):
        gf_exp[i] = x
        gf_log[x] = i
        x = (x << 1) ^ (0x11D if x & 0x80 else 0)
    for i in range(255, 512):
        gf_exp[i] = gf_exp[i - 255]

    def gf_mul(a: int, b: int) -> int:
        return 0 if (a == 0 or b == 0) else gf_exp[gf_log[a] + gf_log[b]]

    def rs_encode(data: List[int], nsym: int) -> List[int]:
        g = [1]
        for i in range(nsym):
            ng = [0] * (len(g) + 1)
            root = gf_exp[i]
            for j, c in enumerate(g):
                ng[j] ^= c
                ng[j + 1] ^= gf_mul(c, root)
            g = ng
        res = list(data) + [0] * nsym
        for i in range(len(data)):
            coef = res[i]
            if coef != 0:
                for j in range(1, len(g)):
                    res[i + j] ^= gf_mul(g[j], coef)
        return res[len(data):]

    _, ecc_cw, b1, d1, b2, d2, align = qr_specs[ver]
    data_cw_total = b1 * d1 + b2 * d2
    bits: List[int] = []

    def push_bits(val: int, n: int) -> None:
        for i in range(n - 1, -1, -1):
            bits.append((val >> i) & 1)

    push_bits(0b0100, 4)
    push_bits(len(raw), 8 if ver <= 9 else 16)
    for b in raw:
        push_bits(b, 8)
    max_bits = data_cw_total * 8
    for _ in range(min(4, max_bits - len(bits))):
        bits.append(0)
    while len(bits) % 8 != 0:
        bits.append(0)
    idx = 0
    while len(bits) < max_bits:
        push_bits(0xEC if idx % 2 == 0 else 0x11, 8)
        idx += 1

    codewords = [sum(bits[i + j] << (7 - j) for j in range(8)) for i in range(0, len(bits), 8)]
    blocks_d, blocks_e, pos = [], [], 0
    for _ in range(b1):
        blk = codewords[pos:pos + d1]
        pos += d1
        blocks_d.append(blk)
        blocks_e.append(rs_encode(blk, ecc_cw))
    for _ in range(b2):
        blk = codewords[pos:pos + d2]
        pos += d2
        blocks_d.append(blk)
        blocks_e.append(rs_encode(blk, ecc_cw))

    final_cw = (
        [blk[i] for i in range(max(d1, d2)) for blk in blocks_d if i < len(blk)]
        + [blk[i] for i in range(ecc_cw) for blk in blocks_e]
    )
    final_bits = [(cw >> i) & 1 for cw in final_cw for i in range(7, -1, -1)]
    final_bits.extend([0] * ({1: 0, 7: 0, 8: 0, 9: 0, 10: 0}.get(ver, 7)))

    size = 17 + 4 * ver
    mat = [[0] * size for _ in range(size)]
    func = [[False] * size for _ in range(size)]

    def set_func(r: int, c: int, val: int) -> None:
        mat[r][c] = 1 if val else 0
        func[r][c] = True

    def place_finder(r0: int, c0: int) -> None:
        for dr in range(-1, 8):
            for dc in range(-1, 8):
                r, c = r0 + dr, c0 + dc
                if 0 <= r < size and 0 <= c < size:
                    in_o = 0 <= dr <= 6 and 0 <= dc <= 6
                    on_b = dr in (0, 6) or dc in (0, 6)
                    in_c = 2 <= dr <= 4 and 2 <= dc <= 4
                    set_func(r, c, 1 if (in_o and (on_b or in_c)) else 0)

    place_finder(0, 0)
    place_finder(0, size - 7)
    place_finder(size - 7, 0)

    for ar in align:
        for ac in align:
            if func[ar][ac]:
                continue
            for dr in range(-2, 3):
                for dc in range(-2, 3):
                    set_func(ar + dr, ac + dc, 1 if (abs(dr) == 2 or abs(dc) == 2 or (dr == 0 and dc == 0)) else 0)

    for i in range(8, size - 8):
        if not func[6][i]:
            set_func(6, i, 1 if i % 2 == 0 else 0)
        if not func[i][6]:
            set_func(i, 6, 1 if i % 2 == 0 else 0)
    set_func(4 * ver + 9, 8, 1)

    for i in range(9):
        func[8][i] = True
        func[i][8] = True
    for i in range(8):
        func[8][size - 1 - i] = True
    for i in range(7):
        func[size - 1 - i][8] = True

    if ver >= 7:
        v_info = ver << 12
        for i in range(5, -1, -1):
            if (v_info >> (i + 12)) & 1:
                v_info ^= (0x1F25 << i)
        v_bits = (ver << 12) | v_info
        for i in range(18):
            bit = (v_bits >> i) & 1
            r, c = i // 3, size - 11 + (i % 3)
            set_func(r, c, bit)
            set_func(c, r, bit)

    bit_idx, col, up = 0, size - 1, True
    while col > 0:
        if col == 6:
            col -= 1
        for r in (range(size - 1, -1, -1) if up else range(size)):
            for dc in (0, -1):
                c = col + dc
                if not func[r][c]:
                    mat[r][c] = final_bits[bit_idx] if bit_idx < len(final_bits) else 0
                    bit_idx += 1
        up = not up
        col -= 2

    conds = [
        lambda r, c: (r + c) % 2 == 0,
        lambda r, c: r % 2 == 0,
        lambda r, c: c % 3 == 0,
        lambda r, c: (r + c) % 3 == 0,
        lambda r, c: (r // 2 + c // 3) % 2 == 0,
        lambda r, c: ((r * c) % 2 + (r * c) % 3) == 0,
        lambda r, c: (((r * c) % 2 + (r * c) % 3) % 2) == 0,
        lambda r, c: (((r + c) % 2 + (r * c) % 3) % 2) == 0,
    ]
    tl_coords = [(8, 0), (8, 1), (8, 2), (8, 3), (8, 4), (8, 5), (8, 7), (8, 8), (7, 8), (5, 8), (4, 8), (3, 8), (2, 8), (1, 8), (0, 8)]
    br_coords = [
        (size - 1, 8), (size - 2, 8), (size - 3, 8), (size - 4, 8), (size - 5, 8), (size - 6, 8), (size - 7, 8),
        (8, size - 8), (8, size - 7), (8, size - 6), (8, size - 5), (8, size - 4), (8, size - 3), (8, size - 2), (8, size - 1),
    ]

    def apply_mask(mid: int) -> List[List[int]]:
        m = [row[:] for row in mat]
        fn = conds[mid]
        for r in range(size):
            for c in range(size):
                if not func[r][c] and fn(r, c):
                    m[r][c] ^= 1
        fmt_data = (0b00 << 3) | mid
        d = fmt_data << 10
        for i in range(4, -1, -1):
            if (d >> (i + 10)) & 1:
                d ^= (0x537 << i)
        fmt = ((fmt_data << 10) | d) ^ 0x5412
        for k in range(15):
            bit = (fmt >> (14 - k)) & 1
            r1, c1 = tl_coords[k]
            m[r1][c1] = bit
            r2, c2 = br_coords[k]
            m[r2][c2] = bit
        return m

    def penalty(m: List[List[int]]) -> int:
        p = 0
        for r in range(size):
            run = 1
            for c in range(1, size):
                if m[r][c] == m[r][c - 1]:
                    run += 1
                else:
                    if run >= 5:
                        p += 3 + (run - 5)
                    run = 1
            if run >= 5:
                p += 3 + (run - 5)
        for c in range(size):
            run = 1
            for r in range(1, size):
                if m[r][c] == m[r - 1][c]:
                    run += 1
                else:
                    if run >= 5:
                        p += 3 + (run - 5)
                    run = 1
            if run >= 5:
                p += 3 + (run - 5)
        for r in range(size - 1):
            for c in range(size - 1):
                s = m[r][c] + m[r][c + 1] + m[r + 1][c] + m[r + 1][c + 1]
                if s in (0, 4):
                    p += 3
        return p

    best = min((apply_mask(mid) for mid in range(8)), key=penalty)
    pad = 2
    total = size + 2 * pad
    scale = 4
    px = total * scale
    paths = [f"M{c + pad} {r + pad}h1v1h-1z" for r in range(size) for c in range(size) if best[r][c]]
    d_attr = "".join(paths)
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{px}" height="{px}" viewBox="0 0 {total} {total}" '
        f'shape-rendering="crispEdges"><rect width="{total}" height="{total}" fill="#ffffff"/>'
        f'<path d="{d_attr}" fill="#0f172a"/></svg>'
    )


def build_qr_svg(url: str) -> str:
    """Gera QR Code em SVG puro (usa segno se disponível, ou gerador autónomo em Python puro)."""
    try:
        import io
        import segno
        qr = segno.make(url, error="m")
        buf = io.BytesIO()
        qr.save(buf, kind="svg", scale=4, border=2, dark="#0f172a", light="#ffffff", xmldecl=False)
        return buf.getvalue().decode("utf-8")
    except Exception:
        try:
            return _build_qr_svg_fallback(url)
        except Exception:
            return ""


def _signed_int64_from_seed(seed: str) -> int:
    """Deriva um inteiro assinado de 64 bits determinístico para GUID/SIGUID do MacroDroid."""
    digest = hashlib.sha256(seed.encode("utf-8")).digest()[:8]
    return int.from_bytes(digest, "big", signed=True)


def build_macrodroid_export_json(webhook_url: str, token: str, macro_name: str = "evoGex 2FA") -> str:
    """
    Gera um ficheiro de exportação MacroDroid (.macro, macroExportVersion=1)
    pronto a importar num toque com gatilhos SMS + Notificações Mensagens
    e pedido HTTP POST direto para o webhook privado do tenant.
    """
    now_ms = int(time.time() * 1000)
    payload = {
        "globalVariables": [],
        "macro": {
            "aiGenerated": 0,
            "breakpoints": [],
            "disabledTimestamp": 0,
            "exportedActionBlocks": [],
            "exportedSharedScenes": [],
            "forceEvenIfNotEnabledTimestamp": 0,
            "isActionBlock": False,
            "isExtra": False,
            "isFavourite": False,
            "lastEditedTimestamp": now_ms,
            "localVariableSeparators": [],
            "localVariables": [],
            "localVarsAlphabetical": True,
            "loggingLevel": 0,
            "m_GUID": _signed_int64_from_seed(f"{token}:macro"),
            "m_actionList": [
                {
                    "requestConfig": {
                        "allFilesAccessPath": "",
                        "allowAnyCertificate": False,
                        "basicAuthEnabled": False,
                        "basicAuthPassword": "",
                        "basicAuthUsername": "",
                        "blockNextAction": False,
                        "clientCertEnabled": False,
                        "clientCertKeyStoreDisplayName": "",
                        "clientCertKeyStoreUri": "",
                        "clientCertPassword": "",
                        "contentBodyDynamicFileName": "",
                        "contentBodyFileDisplayName": "",
                        "contentBodyFileUri": "",
                        "contentBodyFolderDisplayName": "",
                        "contentBodyFolderUri": "",
                        "contentBodySource": 0,
                        "contentBodyText": "{notification} {sms_message}",
                        "contentType": "text/plain",
                        "followRedirects": True,
                        "headerParams": [],
                        "localFileUri": "",
                        "maxTotalDurationSeconds": 3600,
                        "prettifyJson": False,
                        "proxyEnabled": False,
                        "proxyHost": "",
                        "proxyPort": 8080,
                        "proxyType": 0,
                        "queryParams": [],
                        "requestTimeOutSeconds": 30,
                        "requestType": 1,
                        "saveResponseAllFilesAccessPath": "",
                        "saveResponseFileName": "",
                        "saveResponseFolderPathDisplayName": "",
                        "saveResponseFolderPathUri": "",
                        "saveResponseType": 0,
                        "saveResponseUseAllFilesAccess": False,
                        "saveReturnCodeToVariable": False,
                        "saveReturnHeadersToVariable": False,
                        "urlToOpen": webhook_url,
                        "useAllFilesAccess": False,
                        "useLocalFileUri": False,
                        "useStaticContentBodyFile": True,
                    },
                    "disableLogging": False,
                    "m_SIGUID": _signed_int64_from_seed(f"{token}:action:http"),
                    "m_classType": "HttpRequestAction",
                    "m_comment": "",
                    "m_constraintList": [],
                    "m_isDisabled": False,
                    "m_isOrCondition": False,
                }
            ],
            "m_category": "evoGex",
            "m_completed": True,
            "m_constraintList": [],
            "m_description": "Ponte SMS 2FA evoGex.com (RAM Zero-Storage)",
            "m_descriptionOpen": False,
            "m_enabled": True,
            "m_excludeLog": False,
            "m_headingColor": 0,
            "m_isOrCondition": False,
            "m_name": macro_name,
            "m_triggerList": [
                {
                    "enableRegex": False,
                    "enableRegexPhoneNumber": False,
                    "ignoreCase": True,
                    "isExcludeContact": False,
                    "m_exactMatch": False,
                    "m_excludes": False,
                    "m_groupIdList": [],
                    "m_groupNameList": [],
                    "m_option": 3,
                    "m_smsContent": "",
                    "m_smsFromList": [],
                    "m_smsNumber": "",
                    "m_smsNumberExclude": False,
                    "subscriptionId": -1,
                    "disableLogging": False,
                    "m_SIGUID": _signed_int64_from_seed(f"{token}:trigger:sms"),
                    "m_classType": "IncomingSMSTrigger",
                    "m_comment": "",
                    "m_constraintList": [],
                    "m_isDisabled": False,
                    "m_isOrCondition": False,
                },
                {
                    "enableRegex": False,
                    "ignoreCase": True,
                    "m_applicationNameList": ["Mensagens", "Mensagens"],
                    "m_exactMatch": False,
                    "m_excludeApps": False,
                    "m_excludes": False,
                    "m_ignoreOngoing": False,
                    "m_option": 0,
                    "m_packageNameList": [
                        "com.google.android.apps.messaging",
                        "com.samsung.android.messaging",
                    ],
                    "m_soundOption": 0,
                    "m_supressMultiples": True,
                    "m_textContent": "",
                    "matchOptionMessage": 0,
                    "matchOptionTitle": 0,
                    "separateTitleAndMessage": False,
                    "disableLogging": False,
                    "m_SIGUID": _signed_int64_from_seed(f"{token}:trigger:notif"),
                    "m_classType": "NotificationTrigger",
                    "m_comment": "",
                    "m_constraintList": [],
                    "m_isDisabled": False,
                    "m_isOrCondition": False,
                },
            ],
        },
        "macroExportVersion": 1,
    }
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":"))


def render_mobile_panel_html(
    webhook_url: str,
    status_url: str,
    token: str,
    macro_download_url: str = "",
) -> str:
    """Gera página móvel responsiva com botão de 1 toque para importar MacroDroid ou copiar para iPhone."""
    wh_esc = html.escape(webhook_url, quote=True)
    st_esc = html.escape(status_url, quote=True)
    tk_esc = html.escape(token, quote=True)
    dl_esc = html.escape(macro_download_url or "#", quote=True)
    return f"""<!DOCTYPE html>
<html lang="pt">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>evoGex.com · Ponte SMS 2FA</title>
<style>
  body {{ font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background:#07121c; color:#e2e8f0; margin:0; padding:18px; }}
  .wrap {{ max-width:560px; margin:0 auto; display:flex; flex-direction:column; gap:14px; }}
  .card {{ background:#0c1520; border:1px solid #222f3e; border-radius:8px; padding:16px; }}
  .title {{ font-size:18px; font-weight:600; color:#38bdf8; margin:0 0 6px; }}
  .sub {{ font-size:13px; color:#94a3b8; margin:0; line-height:1.45; }}
  .urlbox {{ background:#07121c; border:1px solid #1e3a5f; border-radius:6px; padding:10px; font-family:ui-monospace, monospace; font-size:12px; word-break:break-all; color:#7dd3fc; margin:10px 0; }}
  .btn {{ display:block; text-align:center; text-decoration:none; box-sizing:border-box; background:#0284c7; color:#ffffff; border:none; border-radius:6px; padding:12px 16px; font-weight:600; font-size:14px; cursor:pointer; width:100%; }}
  .btn-green {{ background:#059669; margin-top:10px; }}
  .btn-outline {{ background:#07121c; border:1px solid #38bdf8; color:#38bdf8; }}
  .btn-ok {{ background:#059669; }}
  .badge {{ display:inline-block; padding:5px 10px; border-radius:999px; font-size:12px; font-weight:600; background:#091e1a; color:#34d399; border:1px solid #065f46; }}
  ol {{ margin:8px 0 0 18px; padding:0; font-size:13px; line-height:1.55; color:#cbd5e1; }}
  .hint {{ font-size:12px; color:#94a3b8; margin:8px 0 0; line-height:1.45; }}
</style>
</head>
<body>
<div class="wrap">
  <div class="card">
    <h1 class="title">evoGex.com · Ponte SMS 2FA</h1>
    <p class="sub">100% RAM Zero-Storage (TTL 5 min · destruição imediata após uso · filtro anti-SMS pessoais).</p>
    <div style="margin-top:10px;" id="stBadge"><span class="badge">A verificar ligação...</span></div>
  </div>
  <div class="card">
    <div style="font-size:14px;font-weight:700;color:#38bdf8;margin-bottom:8px;">Android — Configuração Automática (2 toques)</div>
    <a class="btn btn-outline" href="https://play.google.com/store/apps/details?id=com.arlosoft.macrodroid" target="_blank" rel="noreferrer">1. Instalar MacroDroid (Google Play)</a>
    <p class="hint">Se já tem o MacroDroid instalado, avance diretamente para o Passo 2.</p>
    <a class="btn btn-green" href="{dl_esc}" download="evoGex_2FA.macro">2. Importar Macro evoGex Pronta (1 toque)</a>
    <p class="hint">Toque no ficheiro descarregado para abrir no MacroDroid e carregue no botão <span style="display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:50%;background:#ffffff;color:#0f172a;border:1px solid #94a3b8;font-weight:700;font-size:14px;line-height:1;vertical-align:middle;margin:0 2px;">+</span> <strong>(Adicionar)</strong> no canto inferior direito. Defina a bateria do MacroDroid como <strong>Sem Restrições</strong>.</p>
  </div>
  <div class="card">
    <div style="font-size:14px;font-weight:700;color:#38bdf8;">iPhone / iOS (Atalhos Nativos Apple)</div>
    <ol>
      <li>App <strong>Atalhos</strong> → separador <strong>Automação</strong> → Nova Automação por <strong>Mensagem</strong> (contém <code>AT</code> ou <code>código</code>).</li>
      <li>Definir <strong>Executar Imediatamente</strong>.</li>
      <li>Ação <strong>Obter conteúdo do URL</strong> → Método <strong>POST</strong>, corpo Texto com a mensagem recebida e cole o endereço abaixo.</li>
    </ol>
  </div>
  <div class="card">
    <div style="font-size:13px;font-weight:600;color:#f8fafc;">Endereço Privado (Avançado / Copiar para iPhone)</div>
    <div class="urlbox" id="whUrl">{wh_esc}</div>
    <button class="btn" id="copyBtn" onclick="copyUrl()">Copiar Endereço</button>
    <div style="margin-top:8px;font-size:11px;color:#94a3b8;font-family:monospace;">Token: {tk_esc}</div>
  </div>
</div>
<script>
function copyUrl() {{
  const txt = document.getElementById('whUrl').innerText.trim();
  navigator.clipboard.writeText(txt).then(() => {{
    const b = document.getElementById('copyBtn');
    b.innerText = 'Endereço Copiado';
    b.classList.add('btn-ok');
    setTimeout(() => {{ b.innerText = 'Copiar Endereço'; b.classList.remove('btn-ok'); }}, 2500);
  }});
}}
async function pollStatus() {{
  try {{
    const r = await fetch('{st_esc}');
    const d = await r.json();
    const el = document.getElementById('stBadge');
    if (d && d.ok) {{
      if (d.codigos_ativos > 0) {{
        el.innerHTML = '<span class="badge">Ligação Confirmada · ' + d.codigos_ativos + ' código em RAM</span>';
      }} else {{
        el.innerHTML = '<span class="badge">Ponte Online · A aguardar SMS 2FA</span>';
      }}
    }}
  }} catch (e) {{}}
}}
pollStatus();
setInterval(pollStatus, 4000);
</script>
</body>
</html>"""
