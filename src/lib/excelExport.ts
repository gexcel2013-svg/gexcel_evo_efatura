/**
 * Gerador Nativo Multi-Folha Excel (.xlsx OpenXML) — Zero Dependências Externas
 * Suporta múltiplas folhas, compressão DEFLATE por streaming, larguras automáticas,
 * estilos executivos, datas nativas Excel e formatos numéricos (#,##0.00).
 */

export type ExcelCellType = 'string' | 'currency' | 'integer' | 'date';

export interface ExcelColumnDef {
  key: string;
  label: string;
  type: ExcelCellType;
  width?: number;
}

export interface ExcelMetaItem {
  label: string;
  value: string;
}

export interface ExcelExportProgress {
  current: number;
  total: number;
  label: string;
}

export interface ExcelSheetInput {
  name: string;
  title: string;
  subtitle?: string;
  metadata?: ExcelMetaItem[];
  columns: ExcelColumnDef[];
  rows: Record<string, string | number | null | undefined>[];
  topTotalsRow?: Record<string, string | number | null | undefined>;
  bottomTotalsRow?: Record<string, string | number | null | undefined>;
  extraSection?: {
    title: string;
    columns: ExcelColumnDef[];
    rows: Record<string, string | number | null | undefined>[];
    bottomTotalsRow?: Record<string, string | number | null | undefined>;
  };
}

// Tabela CRC32 pré-calculada para ZIP (DEFLATE / STORED)
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32Update(crc: number, bytes: Uint8Array): number {
  let c = crc ^ 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function stripUnpairedSurrogates(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < input.length ? input.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += input[i] + input[i + 1];
        i++;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      // Surrogate baixo isolado: descartar
    } else {
      out += input[i];
    }
  }
  return out;
}

export function escapeXml(value: string): string {
  // Remove caracteres de controlo XML inválidos (inclui \x7F DEL, \uFFFE, \uFFFF e surrogates isolados)
  const clean = stripUnpairedSurrogates(value).replace(
    /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\uFFFE\uFFFF]/g,
    ''
  );
  return clean
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colLetter(colIdx1Based: number): string {
  let n = colIdx1Based;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export function sanitizeSheetName(raw: string, usedNames: Set<string>): string {
  // Excel proíbe \ / ? * [ ] :, controlo, apóstrofos no início/fim, nome 'History' e >31 caracteres
  let base = (raw || 'Folha')
    .replace(/[\x00-\x1F\x7F]/g, '')
    .replace(/[\\/?*\[\]:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^'+|'+$/g, '')
    .trim();

  if (!base) base = 'Folha';
  if (base.toLowerCase() === 'history') base = 'Folha_History';
  if (base.length > 31) {
    base = base.slice(0, 31).replace(/'+$/g, '').trim();
    if (!base) base = 'Folha';
  }

  let candidate = base;
  let counter = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    const suffix = ` (${counter})`;
    const maxLen = Math.max(1, 31 - suffix.length);
    const prefix = base
      .slice(0, maxLen)
      .replace(/^'+|'+$/g, '')
      .trim() || 'F';
    candidate = prefix + suffix;
    counter++;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

function buildStylesXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="3">
    <numFmt numFmtId="164" formatCode="#,##0.00"/>
    <numFmt numFmtId="165" formatCode="#,##0"/>
    <numFmt numFmtId="166" formatCode="dd/mm/yyyy"/>
  </numFmts>
  <fonts count="5">
    <font><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="13"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF0369A1"/><name val="Calibri"/></font>
  </fonts>
  <fills count="6">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0284C7"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE0F2FE"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>
  </fills>
  <borders count="3">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFD7E0EA"/></left>
      <right style="thin"><color rgb="FFD7E0EA"/></right>
      <top style="thin"><color rgb="FFD7E0EA"/></top>
      <bottom style="thin"><color rgb="FFD7E0EA"/></bottom>
      <diagonal/>
    </border>
    <border>
      <left style="thin"><color rgb="FF94A3B8"/></left>
      <right style="thin"><color rgb="FF94A3B8"/></right>
      <top style="thin"><color rgb="FF64748B"/></top>
      <bottom style="double"><color rgb="FF64748B"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="16">
    <!-- 0: Default -->
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <!-- 1: Title -->
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0"/>
    <!-- 2: Meta Label -->
    <xf numFmtId="0" fontId="3" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
    <!-- 3: Meta Value -->
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>
    <!-- 4: Header -->
    <xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <!-- 5: Text Left -->
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <!-- 6: Text Center -->
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <!-- 7: Currency Right -->
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <!-- 8: Integer Right -->
    <xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <!-- 9: Total Text -->
    <xf numFmtId="0" fontId="3" fillId="3" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <!-- 10: Total Currency -->
    <xf numFmtId="164" fontId="3" fillId="3" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <!-- 11: Total Integer -->
    <xf numFmtId="165" fontId="3" fillId="3" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <!-- 12: Top Banner Text -->
    <xf numFmtId="0" fontId="4" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <!-- 13: Top Banner Currency -->
    <xf numFmtId="164" fontId="4" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <!-- 14: Top Banner Integer -->
    <xf numFmtId="165" fontId="4" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <!-- 15: Date Center (dd/mm/yyyy) -->
    <xf numFmtId="166" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
  </cellXfs>
  <cellStyles count="1">
    <cellStyle name="Normal" xfId="0" builtinId="0"/>
  </cellStyles>
</styleSheet>`;
}

const EXCEL_EPOCH_UTC = Date.UTC(1899, 11, 30);

export function parseExcelSerialDate(val: string | number): number | null {
  if (typeof val === 'number') {
    return Number.isFinite(val) && val > 0 ? Math.round(val) : null;
  }
  const s = String(val).trim();
  if (!s) return null;

  let y = 0;
  let m = 0;
  let d = 0;

  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/);
  if (isoMatch) {
    y = Number(isoMatch[1]);
    m = Number(isoMatch[2]);
    d = Number(isoMatch[3]);
  } else {
    const ptMatch = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!ptMatch) return null;
    d = Number(ptMatch[1]);
    m = Number(ptMatch[2]);
    y = Number(ptMatch[3]);
  }

  if (y < 1900 || y > 9999 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }

  const serial = Math.round((dt.getTime() - EXCEL_EPOCH_UTC) / 86400000);
  return Number.isFinite(serial) && serial > 0 ? serial : null;
}

function renderCellXml(
  rowIdx: number,
  colIdx: number,
  val: string | number | null | undefined,
  type: ExcelCellType,
  styleId: number,
  fallbackTextStyleId?: number
): string {
  const ref = `${colLetter(colIdx)}${rowIdx}`;
  if (val === null || val === undefined || val === '') {
    return `<c r="${ref}" s="${styleId}"/>`;
  }

  if (type === 'currency' || type === 'integer') {
    if (typeof val === 'number') {
      if (!Number.isFinite(val)) {
        return `<c r="${ref}" s="${styleId}"/>`;
      }
      const cleanVal =
        type === 'currency' ? Math.round((val + Number.EPSILON) * 100) / 100 : Math.round(val);
      if (!Number.isFinite(cleanVal)) {
        return `<c r="${ref}" s="${styleId}"/>`;
      }
      return `<c r="${ref}" s="${styleId}"><v>${cleanVal}</v></c>`;
    }
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed !== '') {
        const num = Number(trimmed.replace(',', '.'));
        if (Number.isFinite(num)) {
          const cleanVal =
            type === 'currency' ? Math.round((num + Number.EPSILON) * 100) / 100 : Math.round(num);
          if (Number.isFinite(cleanVal)) {
            return `<c r="${ref}" s="${styleId}"><v>${cleanVal}</v></c>`;
          }
        }
      }
    }
  }

  if (type === 'date') {
    const serial = parseExcelSerialDate(val);
    if (serial !== null && Number.isFinite(serial)) {
      return `<c r="${ref}" s="${styleId}"><v>${serial}</v></c>`;
    }
    const textStyle = styleId === 15 ? (fallbackTextStyleId ?? 6) : styleId;
    return `<c r="${ref}" t="inlineStr" s="${textStyle}"><is><t xml:space="preserve">${escapeXml(String(val))}</t></is></c>`;
  }

  const str = String(val);
  return `<c r="${ref}" t="inlineStr" s="${styleId}"><is><t xml:space="preserve">${escapeXml(str)}</t></is></c>`;
}

const WORKSHEET_ROW_BATCH = 2000;

function buildWorksheetXmlChunks(sheet: ExcelSheetInput, encoder: TextEncoder): Uint8Array[] {
  const colsCount = Math.max(sheet.columns.length, sheet.extraSection?.columns.length || 0, 2);
  const colWidths = new Array<number>(colsCount).fill(14);

  const trackWidth = (colIdx0: number, text: string) => {
    const len = Math.min(48, Math.max(10, text.length + 3));
    if (len > colWidths[colIdx0]) colWidths[colIdx0] = len;
  };

  sheet.columns.forEach((col, i) => {
    colWidths[i] = Math.max(colWidths[i], col.width || Math.min(40, col.label.length + 4));
  });

  if (sheet.metadata) {
    for (const meta of sheet.metadata) {
      trackWidth(0, meta.label);
      trackWidth(1, meta.value);
    }
  }
  if (sheet.topTotalsRow) {
    sheet.columns.forEach((col, idx) => {
      const val = sheet.topTotalsRow?.[col.key];
      if (val !== undefined && val !== null) trackWidth(idx, String(val));
    });
  }
  for (const row of sheet.rows) {
    for (let idx = 0; idx < sheet.columns.length; idx++) {
      const col = sheet.columns[idx];
      const val = row[col.key];
      if (val !== undefined && val !== null) {
        const displayStr =
          typeof val === 'number' && Number.isFinite(val) && col.type === 'currency'
            ? val.toFixed(2)
            : String(val);
        trackWidth(idx, displayStr);
      }
    }
  }
  if (sheet.bottomTotalsRow) {
    sheet.columns.forEach((col, idx) => {
      const val = sheet.bottomTotalsRow?.[col.key];
      if (val !== undefined && val !== null) trackWidth(idx, String(val));
    });
  }
  if (sheet.extraSection) {
    sheet.extraSection.columns.forEach((col, idx) => {
      trackWidth(idx, col.label);
    });
    for (const row of sheet.extraSection.rows) {
      for (let idx = 0; idx < sheet.extraSection.columns.length; idx++) {
        const val = row[sheet.extraSection.columns[idx].key];
        if (val !== undefined && val !== null) trackWidth(idx, String(val));
      }
    }
  }

  const colsXml = colWidths
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w.toFixed(1)}" customWidth="1"/>`)
    .join('');

  const xmlChunks: Uint8Array[] = [];
  let rowBuffer: string[] = [];
  let rowIdx = 1;

  const flushRows = () => {
    if (rowBuffer.length > 0) {
      xmlChunks.push(encoder.encode(rowBuffer.join('')));
      rowBuffer = [];
    }
  };

  const pushRow = (rowXml: string) => {
    rowBuffer.push(rowXml);
    if (rowBuffer.length >= WORKSHEET_ROW_BATCH) {
      flushRows();
    }
  };

  xmlChunks.push(
    encoder.encode(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews><sheetView workbookViewId="0" showGridLines="1"/></sheetViews>
  <sheetFormatPr defaultRowHeight="18"/>
  <cols>${colsXml}</cols>
  <sheetData>`
    )
  );

  // Linha 1: Título
  pushRow(
    `<row r="${rowIdx}" ht="24" customHeight="1">${renderCellXml(rowIdx, 1, sheet.title, 'string', 1)}${
      sheet.subtitle ? renderCellXml(rowIdx, 3, sheet.subtitle, 'string', 0) : ''
    }</row>`
  );
  rowIdx += 2;

  // Metadados (filtros aplicados)
  if (sheet.metadata && sheet.metadata.length > 0) {
    for (const meta of sheet.metadata) {
      pushRow(
        `<row r="${rowIdx}" ht="18" customHeight="1">${renderCellXml(rowIdx, 1, meta.label, 'string', 2)}${renderCellXml(
          rowIdx,
          2,
          meta.value,
          'string',
          3
        )}</row>`
      );
      rowIdx++;
    }
    rowIdx++;
  }

  // Totais no topo
  if (sheet.topTotalsRow) {
    const cells = sheet.columns.map((col, idx) => {
      const val = sheet.topTotalsRow?.[col.key];
      const style = col.type === 'currency' ? 13 : col.type === 'integer' ? 14 : 12;
      return renderCellXml(rowIdx, idx + 1, val, col.type, style, 12);
    });
    pushRow(`<row r="${rowIdx}" ht="20" customHeight="1">${cells.join('')}</row>`);
    rowIdx++;
  }

  // Cabeçalho da Tabela Principal
  const headerCells = sheet.columns.map((col, idx) =>
    renderCellXml(rowIdx, idx + 1, col.label, 'string', 4)
  );
  pushRow(`<row r="${rowIdx}" ht="26" customHeight="1">${headerCells.join('')}</row>`);
  rowIdx++;

  // Linhas de Dados
  for (const row of sheet.rows) {
    const cells = sheet.columns.map((col, idx) => {
      const val = row[col.key];
      const style =
        col.type === 'currency'
          ? 7
          : col.type === 'integer'
            ? 8
            : col.type === 'date'
              ? 15
              : 5;
      return renderCellXml(rowIdx, idx + 1, val, col.type, style, 6);
    });
    pushRow(`<row r="${rowIdx}">${cells.join('')}</row>`);
    rowIdx++;
  }

  // Linha Total Geral (Rodapé)
  if (sheet.bottomTotalsRow) {
    const cells = sheet.columns.map((col, idx) => {
      const val = sheet.bottomTotalsRow?.[col.key];
      const style = col.type === 'currency' ? 10 : col.type === 'integer' ? 11 : 9;
      return renderCellXml(rowIdx, idx + 1, val, col.type, style, 9);
    });
    pushRow(`<row r="${rowIdx}" ht="21" customHeight="1">${cells.join('')}</row>`);
    rowIdx++;
  }

  // Secção Extra (usada em ContagemDocumentos)
  if (sheet.extraSection) {
    const extra = sheet.extraSection;
    rowIdx += 2;
    pushRow(
      `<row r="${rowIdx}" ht="22" customHeight="1">${renderCellXml(rowIdx, 1, extra.title, 'string', 1)}</row>`
    );
    rowIdx++;
    const extraHeaders = extra.columns.map((col, idx) =>
      renderCellXml(rowIdx, idx + 1, col.label, 'string', 4)
    );
    pushRow(`<row r="${rowIdx}" ht="26" customHeight="1">${extraHeaders.join('')}</row>`);
    rowIdx++;
    for (const row of extra.rows) {
      const cells = extra.columns.map((col, idx) => {
        const val = row[col.key];
        const style =
          col.type === 'currency'
            ? 7
            : col.type === 'integer'
              ? 8
              : col.type === 'date'
                ? 15
                : 5;
        return renderCellXml(rowIdx, idx + 1, val, col.type, style, 6);
      });
      pushRow(`<row r="${rowIdx}">${cells.join('')}</row>`);
      rowIdx++;
    }
    if (extra.bottomTotalsRow) {
      const extraBottom = extra.bottomTotalsRow;
      const cells = extra.columns.map((col, idx) => {
        const val = extraBottom[col.key];
        const style = col.type === 'currency' ? 10 : col.type === 'integer' ? 11 : 9;
        return renderCellXml(rowIdx, idx + 1, val, col.type, style, 9);
      });
      pushRow(`<row r="${rowIdx}" ht="21" customHeight="1">${cells.join('')}</row>`);
    }
  }

  flushRows();
  xmlChunks.push(
    encoder.encode(`</sheetData>
  <pageSetup paperSize="9" orientation="landscape"/>
</worksheet>`)
  );

  return xmlChunks;
}

interface CompressedZipEntry {
  name: string;
  compressedChunks: Uint8Array[];
  compressedSize: number;
  uncompressedSize: number;
  crc: number;
  method: 0 | 8;
}

async function compressDeflateRawChunks(
  name: string,
  chunks: Uint8Array[]
): Promise<CompressedZipEntry> {
  let crc = 0;
  let uncompressedSize = 0;
  for (const chunk of chunks) {
    crc = crc32Update(crc, chunk);
    uncompressedSize += chunk.length;
  }

  if (typeof CompressionStream !== 'undefined') {
    try {
      const stream = new CompressionStream('deflate-raw');
      const writer = stream.writable.getWriter();
      const reader = stream.readable.getReader();

      const compressedChunks: Uint8Array[] = [];
      let compressedSize = 0;

      const readPromise = (async () => {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value && value.length > 0) {
            compressedChunks.push(value);
            compressedSize += value.length;
          }
        }
      })();

      const writePromise = (async () => {
        for (const chunk of chunks) {
          if (chunk.length > 0) {
            await writer.write(chunk as BufferSource);
          }
        }
        await writer.close();
      })();

      await Promise.all([writePromise, readPromise]);

      return {
        name,
        compressedChunks,
        compressedSize,
        uncompressedSize,
        crc,
        method: 8,
      };
    } catch {
      // Fallback seguro para STORED se CompressionStream('deflate-raw') não estiver disponível no ambiente
    }
  }

  return {
    name,
    compressedChunks: chunks,
    compressedSize: uncompressedSize,
    uncompressedSize,
    crc,
    method: 0,
  };
}

function buildZipBlob(entries: CompressedZipEntry[]): Blob {
  const encoder = new TextEncoder();
  const blobParts: BlobPart[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);

    // Local File Header (30 bytes + filename)
    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed (2.0 para DEFLATE/STORED)
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, entry.method, true); // 8 = DEFLATE, 0 = STORED
    lv.setUint16(10, 0, true); // mod time
    lv.setUint16(12, 0x5421, true); // mod date
    lv.setUint32(14, entry.crc, true);
    lv.setUint32(18, entry.compressedSize, true);
    lv.setUint32(22, entry.uncompressedSize, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lh.set(nameBytes, 30);

    blobParts.push(lh);
    for (const chunk of entry.compressedChunks) {
      blobParts.push(chunk as BlobPart);
    }

    // Central Directory Header (46 bytes + filename)
    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, entry.method, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, entry.crc, true);
    cv.setUint32(20, entry.compressedSize, true);
    cv.setUint32(24, entry.uncompressedSize, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);

    centralParts.push(ch);
    offset += lh.length + entry.compressedSize;
  }

  let centralSize = 0;
  for (const cp of centralParts) {
    centralSize += cp.length;
    blobParts.push(cp as BlobPart);
  }

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);
  blobParts.push(eocd);

  return new Blob(blobParts, {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

function yieldToEventLoop(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 0));
}

export async function gerarXlsxBlob(
  sheets: ExcelSheetInput[],
  onProgress?: (info: ExcelExportProgress) => void
): Promise<Blob> {
  const encoder = new TextEncoder();
  const usedNames = new Set<string>();
  const sanitizedSheets = sheets.map(s => ({
    ...s,
    safeName: sanitizeSheetName(s.name, usedNames),
  }));

  const totalSteps = sanitizedSheets.length + 1;
  onProgress?.({ current: 0, total: totalSteps, label: 'A preparar estrutura Excel...' });

  const entries: CompressedZipEntry[] = [];

  // [Content_Types].xml
  const sheetOverrides = sanitizedSheets
    .map(
      (_, idx) =>
        `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    )
    .join('');

  entries.push(
    await compressDeflateRawChunks('[Content_Types].xml', [
      encoder.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-officedocument.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${sheetOverrides}
</Types>`
      ),
    ])
  );

  // _rels/.rels
  entries.push(
    await compressDeflateRawChunks('_rels/.rels', [
      encoder.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
      ),
    ])
  );

  // xl/workbook.xml
  const workbookSheetsXml = sanitizedSheets
    .map(
      (s, idx) =>
        `<sheet name="${escapeXml(s.safeName)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`
    )
    .join('');

  entries.push(
    await compressDeflateRawChunks('xl/workbook.xml', [
      encoder.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${workbookSheetsXml}</sheets>
</workbook>`
      ),
    ])
  );

  // xl/_rels/workbook.xml.rels
  const sheetRelsXml = sanitizedSheets
    .map(
      (_, idx) =>
        `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`
    )
    .join('');

  entries.push(
    await compressDeflateRawChunks('xl/_rels/workbook.xml.rels', [
      encoder.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheetRelsXml}
  <Relationship Id="rId${sanitizedSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`
      ),
    ])
  );

  // xl/styles.xml
  entries.push(
    await compressDeflateRawChunks('xl/styles.xml', [encoder.encode(buildStylesXml())])
  );

  // xl/worksheets/sheetN.xml (streaming em lotes + compressão imediata por folha)
  for (let idx = 0; idx < sanitizedSheets.length; idx++) {
    const s = sanitizedSheets[idx];
    onProgress?.({
      current: idx + 1,
      total: totalSteps,
      label: `A comprimir folha ${s.safeName}`,
    });
    const xmlChunks = buildWorksheetXmlChunks(s, encoder);
    entries.push(await compressDeflateRawChunks(`xl/worksheets/sheet${idx + 1}.xml`, xmlChunks));
    if (idx + 1 < sanitizedSheets.length) {
      await yieldToEventLoop();
    }
  }

  onProgress?.({ current: totalSteps, total: totalSteps, label: 'A finalizar ficheiro .xlsx...' });
  return buildZipBlob(entries);
}

export async function gerarXlsxBytes(
  sheets: ExcelSheetInput[],
  onProgress?: (info: ExcelExportProgress) => void
): Promise<Uint8Array> {
  const blob = await gerarXlsxBlob(sheets, onProgress);
  return new Uint8Array(await blob.arrayBuffer());
}

function downloadBlob(blob: Blob, filename: string) {
  const safeName = filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 15000);
}

/**
 * 1. Exporta um único mapa ativo para .xlsx
 */
export async function exportarMapaUnicoXlsx(
  nomeFicheiro: string,
  sheet: ExcelSheetInput,
  onProgress?: (info: ExcelExportProgress) => void
): Promise<void> {
  const blob = await gerarXlsxBlob([sheet], onProgress);
  downloadBlob(blob, nomeFicheiro);
}

/**
 * 2. Exporta todos os mapas e tabelas de suporte num único livro .xlsx
 */
export async function exportarTodosMapasXlsx(
  nomeFicheiro: string,
  sheets: ExcelSheetInput[],
  onProgress?: (info: ExcelExportProgress) => void
): Promise<void> {
  if (!sheets.length) return;
  const blob = await gerarXlsxBlob(sheets, onProgress);
  downloadBlob(blob, nomeFicheiro);
}

export interface DocHorizontalExportRow {
  contraparte_nif: string;
  contraparte_nome: string;
  tipo_doc: string;
  n_fatura: string;
  data_emissao: string;
  base_tributavel: number;
  total_iva: number;
  total_liquido: number;
  base_ise: number;
  base_red: number;
  iva_red: number;
  base_int: number;
  iva_int: number;
  base_nor: number;
  iva_nor: number;
}

const COLUNAS_RESUMO_DOCS: ExcelColumnDef[] = [
  { key: 'contraparte_nif', label: 'NIF Entidade', type: 'string', width: 13 },
  { key: 'contraparte_nome', label: 'Nome Contraparte', type: 'string', width: 34 },
  { key: 'tipo_doc', label: 'Tipo Doc', type: 'string', width: 18 },
  { key: 'n_fatura', label: 'N.º Fatura', type: 'string', width: 24 },
  { key: 'data_emissao', label: 'Data Emissão', type: 'date', width: 13 },
  { key: 'base_tributavel', label: 'Base Tributável', type: 'currency', width: 15 },
  { key: 'total_iva', label: 'Total IVA', type: 'currency', width: 14 },
  { key: 'total_liquido', label: 'Total Líquido', type: 'currency', width: 15 },
  { key: 'base_ise', label: 'Base Isenta', type: 'currency', width: 14 },
  { key: 'base_red', label: 'Base Red.', type: 'currency', width: 14 },
  { key: 'iva_red', label: 'IVA Red.', type: 'currency', width: 13 },
  { key: 'base_int', label: 'Base Int.', type: 'currency', width: 14 },
  { key: 'iva_int', label: 'IVA Int.', type: 'currency', width: 13 },
  { key: 'base_nor', label: 'Base Nor.', type: 'currency', width: 14 },
  { key: 'iva_nor', label: 'IVA Nor.', type: 'currency', width: 13 },
];

function safeFiniteNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function round2Export(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function somarDocsExport(docs: DocHorizontalExportRow[]): Record<string, string | number> {
  const acc = {
    contraparte_nif: 'Total Geral',
    contraparte_nome: `${docs.length} doc(s)`,
    tipo_doc: '',
    n_fatura: '',
    data_emissao: '',
    base_tributavel: 0,
    total_iva: 0,
    total_liquido: 0,
    base_ise: 0,
    base_red: 0,
    iva_red: 0,
    base_int: 0,
    iva_int: 0,
    base_nor: 0,
    iva_nor: 0,
  };
  for (const d of docs) {
    acc.base_tributavel += safeFiniteNum(d.base_tributavel);
    acc.total_iva += safeFiniteNum(d.total_iva);
    acc.total_liquido += safeFiniteNum(d.total_liquido);
    acc.base_ise += safeFiniteNum(d.base_ise);
    acc.base_red += safeFiniteNum(d.base_red);
    acc.iva_red += safeFiniteNum(d.iva_red);
    acc.base_int += safeFiniteNum(d.base_int);
    acc.iva_int += safeFiniteNum(d.iva_int);
    acc.base_nor += safeFiniteNum(d.base_nor);
    acc.iva_nor += safeFiniteNum(d.iva_nor);
  }
  acc.base_tributavel = round2Export(acc.base_tributavel);
  acc.total_iva = round2Export(acc.total_iva);
  acc.total_liquido = round2Export(acc.total_liquido);
  acc.base_ise = round2Export(acc.base_ise);
  acc.base_red = round2Export(acc.base_red);
  acc.iva_red = round2Export(acc.iva_red);
  acc.base_int = round2Export(acc.base_int);
  acc.iva_int = round2Export(acc.iva_int);
  acc.base_nor = round2Export(acc.base_nor);
  acc.iva_nor = round2Export(acc.iva_nor);
  return acc;
}

export function prepararFolhasDivididoPorFornecedor(
  nomeEntidadeTitular: string,
  ano: number,
  cv: 'C' | 'V',
  docs: DocHorizontalExportRow[]
): ExcelSheetInput[] {
  const totaisGerais = somarDocsExport(docs);
  const folhas: ExcelSheetInput[] = [
    {
      name: 'ResumoDocs',
      title: `Resumo Documentos (${cv === 'C' ? 'Compras' : 'Vendas'} · ${ano})`,
      subtitle: nomeEntidadeTitular,
      metadata: [
        { label: 'Entidade', value: nomeEntidadeTitular },
        { label: 'Fluxo / Ano', value: `${cv === 'C' ? 'Compras (C)' : 'Vendas (V)'} · ${ano}` },
      ],
      columns: COLUNAS_RESUMO_DOCS,
      rows: docs.map(d => ({ ...d })),
      topTotalsRow: { ...totaisGerais, contraparte_nif: 'Totais', contraparte_nome: '' },
      bottomTotalsRow: totaisGerais,
    },
  ];

  // Agrupar por NIF da contraparte mantendo ordem alfabética / NIF
  const grupos = new Map<string, { nome: string; docs: DocHorizontalExportRow[] }>();
  for (const d of docs) {
    const nifKey = (d.contraparte_nif || 'SEM_NIF').trim() || 'SEM_NIF';
    const existing = grupos.get(nifKey);
    if (existing) {
      existing.docs.push(d);
    } else {
      grupos.set(nifKey, {
        nome: d.contraparte_nome || nifKey,
        docs: [d],
      });
    }
  }

  const chavesOrdenadas = Array.from(grupos.keys()).sort((a, b) => a.localeCompare(b));
  for (const nifKey of chavesOrdenadas) {
    const grupo = grupos.get(nifKey)!;
    const totaisGrupo = somarDocsExport(grupo.docs);
    folhas.push({
      name: nifKey,
      title: `${nifKey} — ${grupo.nome}`,
      subtitle: `${nomeEntidadeTitular} (${ano})`,
      columns: COLUNAS_RESUMO_DOCS,
      rows: grupo.docs.map(d => ({ ...d })),
      topTotalsRow: { ...totaisGrupo, contraparte_nif: 'Totais', contraparte_nome: grupo.nome },
      bottomTotalsRow: totaisGrupo,
    });
  }

  return folhas;
}

/**
 * 3. Exporta ResumoDocs dividido por fornecedor/cliente: 1.ª folha geral + 1 folha por NIF
 */
export async function exportarDivididoPorFornecedorXlsx(
  nomeFicheiro: string,
  nomeEntidadeTitular: string,
  ano: number,
  cv: 'C' | 'V',
  docs: DocHorizontalExportRow[],
  onProgress?: (info: ExcelExportProgress) => void
): Promise<void> {
  if (!docs.length) return;
  const folhas = prepararFolhasDivididoPorFornecedor(nomeEntidadeTitular, ano, cv, docs);
  const blob = await gerarXlsxBlob(folhas, onProgress);
  downloadBlob(blob, nomeFicheiro);
}
