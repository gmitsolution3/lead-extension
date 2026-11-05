import type { Lead } from '@/types/lead';
import { generateLeadId } from '@/types/lead';

export function parseCsvRows(csvText: string): string[][] {
  const text = csvText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let insideQuotes = false;
  let i = 0;

  while (i < text.length) {
    const char = text[i];

    if (insideQuotes) {
      if (char === '"') {
        if (i + 1 < text.length && text[i + 1] === '"') {
          // Escaped quote
          currentCell += '"';
          i += 2;
          continue;
        } else {
          // Closing quote
          insideQuotes = false;
          i++;
          continue;
        }
      } else {
        currentCell += char;
        i++;
        continue;
      }
    } else {
      if (char === '"') {
        insideQuotes = true;
        i++;
        continue;
      } else if (char === ',') {
        currentRow.push(currentCell.trim());
        currentCell = '';
        i++;
        continue;
      } else if (char === '\r') {
        if (i + 1 < text.length && text[i + 1] === '\n') {
          i++;
        }
        currentRow.push(currentCell.trim());
        rows.push(currentRow);
        currentRow = [];
        currentCell = '';
        i++;
        continue;
      } else if (char === '\n') {
        currentRow.push(currentCell.trim());
        rows.push(currentRow);
        currentRow = [];
        currentCell = '';
        i++;
        continue;
      } else {
        currentCell += char;
        i++;
        continue;
      }
    }
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell.trim());
    rows.push(currentRow);
  }

  return rows.filter((r) => r.some((cell) => cell.length > 0));
}

export function parseLeadsFromCsv(csvText: string): Lead[] {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) return [];

  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const colIndex = {
    source: headers.indexOf('source'),
    name: headers.indexOf('name'),
    phone: headers.indexOf('phone'),
    email: headers.indexOf('email'),
    website: headers.indexOf('website'),
    address: headers.indexOf('address'),
    facebook: headers.indexOf('facebook'),
    instagram: headers.indexOf('instagram'),
    linkedin: headers.indexOf('linkedin'),
    whatsapp: headers.indexOf('whatsapp'),
  };

  const leads: Lead[] = [];
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const getVal = (idx: number) => (idx !== -1 && row[idx] !== undefined ? row[idx].trim() : '');

    const name = getVal(colIndex.name);
    if (!name) continue;

    const lead: Lead = {
      id: generateLeadId(),
      source: getVal(colIndex.source) || 'CSV Import',
      name,
      phone: getVal(colIndex.phone),
      email: getVal(colIndex.email),
      website: getVal(colIndex.website),
      address: getVal(colIndex.address) || undefined,
      facebook: getVal(colIndex.facebook) || undefined,
      instagram: getVal(colIndex.instagram) || undefined,
      linkedin: getVal(colIndex.linkedin) || undefined,
      whatsapp: getVal(colIndex.whatsapp) || undefined,
    };
    leads.push(lead);
  }

  return leads;
}

export function generateCsv(leads: Lead[]): string {
  const rows = leads.map((l) =>
    [
      l.source,
      l.name,
      l.phone,
      l.email,
      l.website,
      l.address ?? '',
      l.facebook ?? '',
      l.instagram ?? '',
      l.linkedin ?? '',
      l.whatsapp ?? '',
    ]
      .map((v) => `"${(v || '').replace(/"/g, '""')}"`)
      .join(',')
  );
  // \uFEFF is UTF-8 Byte Order Mark for proper rendering in Excel
  return (
    '\uFEFF' +
    [
      'Source,Name,Phone,Email,Website,Address,Facebook,Instagram,LinkedIn,WhatsApp',
      ...rows,
    ].join('\r\n')
  );
}

export function generateXml(leads: Lead[]): string {
  const x = (s: string) =>
    (s || '').replace(/[<>&'"]/g, (c) =>
      ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c] ?? c)
    );
  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n<leads>\n';
  for (const l of leads) {
    xml += `  <lead>\n    <source>${x(l.source)}</source>\n    <name>${x(l.name)}</name>\n`;
    xml += `    <phone>${x(l.phone)}</phone>\n    <email>${x(l.email)}</email>\n`;
    xml += `    <website>${x(l.website)}</website>\n    <address>${x(l.address ?? '')}</address>\n`;
    xml += `    <facebook>${x(l.facebook ?? '')}</facebook>\n`;
    xml += `    <instagram>${x(l.instagram ?? '')}</instagram>\n`;
    xml += `    <linkedin>${x(l.linkedin ?? '')}</linkedin>\n`;
    xml += `    <whatsapp>${x(l.whatsapp ?? '')}</whatsapp>\n`;
    xml += `  </lead>\n`;
  }
  xml += '</leads>';
  return xml;
}

export function sanitizeQueryForFilename(queryName?: string): string {
  if (!queryName) return 'all';
  const clean = queryName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 30);
  return clean || 'search';
}

export function exportCsv(
  leads: Lead[],
  queryNameOrCallback?: string | (() => void),
  callback?: () => void
): boolean {
  if (!leads.length) return false;
  const queryName = typeof queryNameOrCallback === 'string' ? queryNameOrCallback : undefined;
  const cb = typeof queryNameOrCallback === 'function' ? queryNameOrCallback : callback;
  const csv = generateCsv(leads);
  const cleanName = sanitizeQueryForFilename(queryName);
  const filename = `leads_${cleanName}_${Date.now()}.csv`;

  chrome.downloads.download(
    {
      url: 'data:text/csv;charset=utf-8,' + encodeURIComponent(csv),
      filename,
      saveAs: true,
    },
    () => cb?.()
  );
  return true;
}

export function exportXml(
  leads: Lead[],
  queryNameOrCallback?: string | (() => void),
  callback?: () => void
): boolean {
  if (!leads.length) return false;
  const queryName = typeof queryNameOrCallback === 'string' ? queryNameOrCallback : undefined;
  const cb = typeof queryNameOrCallback === 'function' ? queryNameOrCallback : callback;
  const xml = generateXml(leads);
  const cleanName = sanitizeQueryForFilename(queryName);
  const filename = `leads_${cleanName}_${Date.now()}.xml`;

  chrome.downloads.download(
    {
      url: 'data:application/xml;charset=utf-8,' + encodeURIComponent(xml),
      filename,
      saveAs: true,
    },
    () => cb?.()
  );
  return true;
}
