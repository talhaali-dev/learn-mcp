// Preserve physical line numbers so users can find rejected rows in the source file.
export function parseCsv(csv: string): { row: number; fields: string[] }[] {
  const text = csv.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const records: { row: number; fields: string[] }[] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  let closed = false;
  let row = 1;
  let line = 1;

  function pushField() {
    record.push(field);
    field = '';
    closed = false;
  }
  function pushRecord() {
    pushField();
    if (record.some((value) => value.trim())) records.push({ row,fields:record });
    record = [];
  }

  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        field += '"';
        index++;
      } else if (character === '"') {
        quoted = false;
        closed = true;
      } else {
        field += character;
        if (character === '\n') line++;
      }
    } else if (character === ',') {
      pushField();
    } else if (character === '\n') {
      pushRecord();
      row = ++line;
    } else if (character === '"' && !field && !closed) {
      quoted = true;
    } else {
      if (character === '"' || closed) throw new Error(`Invalid CSV quoting on line ${line}.`);
      field += character;
    }
  }
  if (quoted) throw new Error(`Unclosed quoted CSV field on line ${row}.`);
  pushRecord();
  const [header,...data] = records;
  if (!header || data.length < 1 || data.length > 500) throw new Error('Supply a header and 1 to 500 data rows.');
  if (header.fields.map((value) => value.trim().toLowerCase()).join(',') !== 'sku,price_minor')
    throw new Error('CSV header must be sku,price_minor.');
  return data;
}
