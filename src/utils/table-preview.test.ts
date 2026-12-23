import { describe, it, expect } from 'vitest';
import { parseCsv, parseSheets } from './table-preview';

describe('preview tables', () => {
  it('parses CSV with quotes, newlines in quotes and other separators', () => {
    expect(parseCsv('name,note\n"Smith, J","said ""hi""\nthen left"\nLee,ok\n')).toEqual([
      ['name', 'note'],
      ['Smith, J', 'said "hi"\nthen left'],
      ['Lee', 'ok'],
    ]);
    expect(parseCsv('a;b\n1;2')).toEqual([['a', 'b'], ['1', '2']]);
    expect(parseCsv('a\tb\r\n1\t2')).toEqual([['a', 'b'], ['1', '2']]);
    expect(parseCsv('x\n1\n2\n3', 2)).toHaveLength(2);
  });

  it('splits extracted spreadsheets into sheets', () => {
    expect(parseSheets('--- Sheet: Stock ---\nitem\tqty\npear\t4\n\n--- Sheet: Notes ---\nok\n')).toEqual([
      { name: 'Stock', rows: [['item', 'qty'], ['pear', '4']] },
      { name: 'Notes', rows: [['ok']] },
    ]);
  });
});
