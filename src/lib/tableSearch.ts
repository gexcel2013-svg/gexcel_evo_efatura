/**
 * Motor de Pesquisa Universal Multi-Coluna para Tabelas — Ecossistema Gexcel EVO.
 * Insensível a maiúsculas e acentos, suporta múltiplos termos separados por espaço
 * e ignora valores vazios/nulos.
 */

export function normalizeSearchText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function matchesUniversalSearch(query: string, fields: Array<unknown>): boolean {
  const normQuery = normalizeSearchText(query);
  if (!normQuery) return true;
  const tokens = normQuery.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;

  const haystack = fields
    .map((f) => normalizeSearchText(f))
    .filter(Boolean)
    .join(' ');

  if (!haystack) return false;
  return tokens.every((tok) => haystack.includes(tok));
}
