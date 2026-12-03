/**
 * Utilitário partilhado para formatação e ordenação cronológica
 * da coluna universal «Última Execução» (Manual e 2.º Plano).
 */

function parseExecucaoDate(raw?: string | number | null): Date | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    const ms = raw > 1e12 ? raw : raw * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const s = String(raw).trim();
  if (!s || s === '0' || s === '-' || s === '—') return null;

  if (/^\d{9,13}(\.\d+)?$/.test(s)) {
    const num = Number(s);
    if (Number.isFinite(num) && num > 0) {
      const d = new Date(num > 1e12 ? num : num * 1000);
      return Number.isNaN(d.getTime()) ? null : d;
    }
  }

  const mPt = s.match(/^(\d{2})[/-](\d{2})[/-](\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (mPt) {
    const [, dd, mm, yyyy, hh = '00', mi = '00', ss = '00'] = mPt;
    const d = new Date(Number(yyyy), Number(mm) - 1, Number(dd), Number(hh), Number(mi), Number(ss));
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const isoCandidate = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s) ? s.replace(' ', 'T') : s;
  const d = new Date(isoCandidate);
  if (!Number.isNaN(d.getTime())) return d;

  return null;
}

export function formatarUltimaExecucao(raw?: string | number | null): string {
  const d = parseExecucaoDate(raw);
  if (!d) return '—';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
}

export function formatarUltimaExecucaoCompleta(raw?: string | number | null, modo?: string | null): string {
  const d = parseExecucaoDate(raw);
  if (!d) return 'Sem registo de execução';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const sufixoModo =
    modo === 'segundo_plano'
      ? ' · Executada em 2.º plano'
      : modo === 'manual'
        ? ' · Execução manual'
        : '';
  return `Última execução: ${dd}/${mm}/${yyyy} às ${hh}:${mi}:${ss}${sufixoModo}`;
}

export function chaveOrdenacaoExecucao(raw?: string | number | null): number {
  const d = parseExecucaoDate(raw);
  return d ? d.getTime() : 0;
}
