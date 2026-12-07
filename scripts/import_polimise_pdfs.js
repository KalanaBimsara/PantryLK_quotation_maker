// Applies scripts/data/polimise_pdf_items.json (read from the Polimise price-list PDFs:
// NUOMI series, NUOMI sinks/faucets, NUOMI Gola profiles, Hafele appliances) to the catalog.
//
// Rows with "match" (an existing PLM-NM-### article no.) update that item: the real article
// code and the PDF price, plus the name when "rename" is set. Other rows are added as new items
// unless their id is already in the catalog. Images were copied to public/images/products
// when the data file was built; "imageFrom" reuses the image of another existing item.
//
// Usage: node scripts/import_polimise_pdfs.js
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const productsPath = path.join(ROOT, 'data', 'products.json');
const defaultPath = path.join(ROOT, 'data', 'products_default.json');
const rows = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'polimise_pdf_items.json'), 'utf-8'));
const catalog = JSON.parse(fs.readFileSync(productsPath, 'utf-8'));

const byId = new Map(catalog.map((p) => [p.id, p]));
const byArticle = new Map(catalog.filter((p) => p.id.startsWith('polimise_')).map((p) => [p.articleNo, p]));
const added = [];
const updated = [];

for (const row of rows) {
  if (row.match) {
    const p = byArticle.get(row.match);
    if (!p) { console.warn('No existing item', row.match, 'for', row.articleNo); continue; }
    const changes = {};
    if (p.articleNo !== row.articleNo) changes.articleNo = row.articleNo;
    if (Math.abs(Number(p.mrp) - row.mrp) > 0.5) changes.mrp = row.mrp;
    if (row.rename && p.name !== row.name) changes.name = row.name;
    if (Object.keys(changes).length) {
      updated.push({ id: p.id, from: { articleNo: p.articleNo, mrp: p.mrp, name: p.name }, fields: changes });
      Object.assign(p, changes);
    }
    continue;
  }
  if (byId.has(row.id)) continue;

  let image = row.image || '/images/placeholder.svg';
  if (row.imageFrom) image = (byArticle.get(row.imageFrom) || {}).image || image;
  const item = {
    id: row.id,
    catalog: 'Polimise',
    category: row.category,
    subcategory: row.subcategory,
    articleNo: row.articleNo,
    name: row.name,
    description: row.description,
    unit: row.unit,
    perSqfRate: null,
    mrp: row.mrp,
    image,
    inStock: true,
    shop: 'Polimise',
  };
  catalog.push(item);
  byId.set(item.id, item);
  added.push(item.id);
}

fs.writeFileSync(productsPath, JSON.stringify(catalog, null, 2), 'utf-8');
fs.writeFileSync(defaultPath, JSON.stringify(catalog, null, 2), 'utf-8');
fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'out', 'polimise_changes.json'), JSON.stringify({ added, updated }, null, 2));
console.log(`Added ${added.length}, updated ${updated.length}`);
