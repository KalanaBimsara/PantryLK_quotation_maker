// Adds MM Noorbhoy items from selected store collections to data/products.json
// (and products_default.json), downloads their images, and refreshes the price,
// name and description of items that are already in the catalog.
//
// Usage: node scripts/import_noorbhoy_collections.js [--cache file.json]
// Writes the ids it added or changed to scripts/out/noorbhoy_changes.json,
// which scripts/sync_products_to_supabase.js uploads.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

// Collection handle -> catalog category
const COLLECTIONS = {
  'fluted-wall-panels-category-1': 'PVC Panels',
  'mfc-boards-category': 'Boards',
  'edge-bandings-category': 'Edge Banding',
  'compact-laminated-sheets-category': 'Laminates & Compact Sheets',
  'laminates-category': 'Laminates & Compact Sheets',
  'mdf-boards-category': 'Boards',
  'drawer-railing-category': 'Drawer Systems',
  'cabinet-handles-knobs': 'Aluminium Profiles & Handles',
  'concealed-hinges-category': 'Hinges',
  'all-profiles-category': 'Aluminium Profiles & Handles',
};

const ROOT = path.join(__dirname, '..');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// The store answers Node's fetch with 429 but serves curl, so requests go through curl.
function curlJson(url) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const out = execFileSync('curl', ['-s', '-A', UA, '-w', '\n%{http_code}', url], { maxBuffer: 64 * 1024 * 1024 }).toString();
    const status = out.slice(out.lastIndexOf('\n') + 1).trim();
    if (status === '200') return JSON.parse(out.slice(0, out.lastIndexOf('\n')));
    console.log(`  HTTP ${status} for ${url}, waiting 65s`);
    sleep(65000);
  }
  throw new Error(`Gave up on ${url}`);
}

function fetchCollection(handle) {
  const products = [];
  for (let page = 1; page < 20; page++) {
    const data = curlJson(`https://noorbhoy.com/collections/${handle}/products.json?limit=250&page=${page}`);
    products.push(...data.products);
    sleep(3000);
    if (data.products.length < 250) break;
  }
  return products;
}

function cleanHtml(html) {
  return (html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function unitFor(category, title) {
  if (category === 'Edge Banding' || /per met(er|re)/i.test(title)) return 'Mtr';
  return 'No';
}

function downloadImage(url, dest) {
  if (fs.existsSync(dest) && fs.statSync(dest).size > 1000) return true;
  const sized = url + (url.includes('?') ? '&' : '?') + 'width=600';
  try {
    execFileSync('curl', ['-s', '-f', '-L', '-A', UA, '-o', dest, sized]);
    return fs.existsSync(dest) && fs.statSync(dest).size > 500;
  } catch (e) {
    if (fs.existsSync(dest)) fs.unlinkSync(dest);
    return false;
  }
}

function main() {
  const cacheIdx = process.argv.indexOf('--cache');
  const raw = cacheIdx > 0
    ? JSON.parse(fs.readFileSync(process.argv[cacheIdx + 1], 'utf-8'))
    : Object.fromEntries(Object.keys(COLLECTIONS).map((h) => { console.log('Fetching', h); return [h, fetchCollection(h)]; }));

  const productsPath = path.join(ROOT, 'data', 'products.json');
  const defaultPath = path.join(ROOT, 'data', 'products_default.json');
  const urlsPath = path.join(ROOT, 'data', 'product_urls.json');
  const imagesDir = path.join(ROOT, 'public', 'images', 'products');
  const catalog = JSON.parse(fs.readFileSync(productsPath, 'utf-8'));
  const urls = JSON.parse(fs.readFileSync(urlsPath, 'utf-8'));
  const byId = new Map(catalog.map((p) => [p.id, p]));

  const added = [];
  const updated = [];
  const seen = new Set();

  for (const [handle, category] of Object.entries(COLLECTIONS)) {
    for (const p of raw[handle] || []) {
      urls[`noorbhoy_${p.id}`] = `https://noorbhoy.com/products/${p.handle}`;
      const title = p.title.trim();
      const description = cleanHtml(p.body_html);

      for (const v of p.variants) {
        const id = `noorbhoy_${p.id}_${v.id}`;
        if (seen.has(id)) continue; // a product can sit in more than one collection
        seen.add(id);

        let name = `MM Noorbhoy - ${title}`;
        if (p.variants.length > 1 && v.title && v.title !== 'Default Title' && !name.toLowerCase().includes(v.title.trim().toLowerCase())) {
          name += ` (${v.title.trim()})`;
        }
        const mrp = parseFloat(v.price) || 0;
        const existing = byId.get(id);

        if (existing) {
          const changes = {};
          if (Math.abs(Number(existing.mrp) - mrp) > 0.5) changes.mrp = mrp;
          if (existing.name !== name) changes.name = name;
          if (description && existing.description !== description) changes.description = description;
          if (v.sku && v.sku.trim() && existing.articleNo !== v.sku.trim()) changes.articleNo = v.sku.trim();
          if (Object.keys(changes).length) {
            Object.assign(existing, changes);
            updated.push({ id, fields: Object.keys(changes) });
          }
          continue;
        }

        const img = v.featured_image || p.images[0];
        let image = '/images/placeholder.svg';
        if (img && img.src) {
          const ext = path.extname(img.src.split('?')[0]) || '.jpg';
          const file = `noorbhoy_${p.id}_${v.id}${ext}`;
          if (downloadImage(img.src, path.join(imagesDir, file))) image = `/images/products/${file}`;
        }

        const item = {
          id,
          catalog: 'MM Noorbhoy',
          category,
          subcategory: p.product_type || category,
          articleNo: (v.sku && v.sku.trim()) || `NBH-${p.id}`,
          name,
          description: description || `${name}. Supplied by MM Noorbhoy & Co.`,
          unit: unitFor(category, title),
          perSqfRate: null,
          mrp,
          image,
          inStock: Boolean(v.available),
          shop: 'MM Noorbhoy',
        };
        catalog.push(item);
        byId.set(id, item);
        added.push(id);
        if (added.length % 50 === 0) console.log(`  ${added.length} new items so far`);
      }
    }
  }

  fs.writeFileSync(productsPath, JSON.stringify(catalog, null, 2), 'utf-8');
  fs.writeFileSync(defaultPath, JSON.stringify(catalog, null, 2), 'utf-8');
  fs.writeFileSync(urlsPath, JSON.stringify(urls, null, 2), 'utf-8');

  fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });
  fs.writeFileSync(path.join(__dirname, 'out', 'noorbhoy_changes.json'), JSON.stringify({ added, updated }, null, 2));
  const missingImages = added.filter((id) => byId.get(id).image.includes('placeholder')).length;
  console.log(`Added ${added.length}, updated ${updated.length}, new items without an image: ${missingImages}`);
}

main();
