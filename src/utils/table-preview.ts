/** Tables for attachment previews: CSV text, and the "--- Sheet: name ---" + TSV text extracted from spreadsheets. */

export const MAX_PREVIEW_ROWS = 1000;

/** RFC 4180-ish CSV (quotes, doubled quotes, newlines inside quotes); `;` or tab when the first line has those instead. */
export function parseCsv(text: string, maxRows = MAX_PREVIEW_ROWS): string[][] {
  const first = text.split('\n', 1)[0];
  const count = (c: string) => first.split(c).length - 1;
  const sep = count('\t') > count(',') && count('\t') >= count(';') ? '\t' : count(';') > count(',') ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
      continue;
    }
    if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      if (rows.length >= maxRows) return rows;
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** The sheets of an extracted spreadsheet: name and rows. */
export function parseSheets(text: string, maxRows = MAX_PREVIEW_ROWS): Array<{ name: string; rows: string[][] }> {
  const sheets: Array<{ name: string; rows: string[][] }> = [];
  for (const line of text.split('\n')) {
    const head = /^--- Sheet: (.*) ---$/.exec(line);
    if (head) {
      sheets.push({ name: head[1], rows: [] });
      continue;
    }
    if (!sheets.length) sheets.push({ name: 'Sheet', rows: [] });
    const sheet = sheets[sheets.length - 1];
    if (line === '' && sheet.rows.length === 0) continue;
    if (sheet.rows.length < maxRows) sheet.rows.push(line.split('\t'));
  }
  // Trailing blank lines
  for (const s of sheets) while (s.rows.length && s.rows[s.rows.length - 1].every((c) => c === '')) s.rows.pop();
  return sheets;
}
