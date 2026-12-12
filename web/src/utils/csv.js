// Reads a product spreadsheet exported as CSV. Columns: name, price (required);
// sku, section, description, available (optional). Quoted fields may contain commas.
export const CATALOG_TEMPLATE = [
  'sku,name,price,section,description,available',
  'MILK-1,Fresh milk 1L,65,Dairy,Full cream,yes',
  'BREAD-1,Bread loaf,25,Bakery,,yes',
  'WATER-1,Water 500ml,15,Drinks,,no',
].join('\n');

function splitLine(line) {
  const out = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
      } else {
        current += c;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ',') {
      out.push(current);
      current = '';
    } else {
      current += c;
    }
  }
  out.push(current);
  return out.map((s) => s.trim());
}

// Returns { rows, errors }. Rows with problems are left out and listed in errors (file line numbers).
export function parseCatalogCsv(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length < 2) return { rows: [], errors: [{ line: 1, message: 'The file needs a header row and at least one product' }] };

  const header = splitLine(lines[0]).map((h) => h.toLowerCase());
  if (!header.includes('name') || !header.includes('price')) {
    return { rows: [], errors: [{ line: 1, message: 'The header must include name and price columns' }] };
  }

  const rows = [];
  const errors = [];
  lines.slice(1).forEach((line, index) => {
    const lineNumber = index + 2;
    const cells = splitLine(line);
    const get = (column) => {
      const at = header.indexOf(column);
      return at === -1 ? '' : cells[at] || '';
    };
    const name = get('name');
    const price = Number(get('price'));
    if (!name) return errors.push({ line: lineNumber, message: 'Name is missing' });
    if (!Number.isFinite(price) || price <= 0) return errors.push({ line: lineNumber, message: `Price "${get('price')}" must be a number above 0` });
    rows.push({
      sku: get('sku') || null,
      name,
      price,
      section: get('section') || null,
      description: get('description') || null,
      available: get('available') || 'yes',
    });
  });
  return { rows, errors };
}
