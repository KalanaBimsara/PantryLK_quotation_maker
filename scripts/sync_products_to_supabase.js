// Uploads catalog items from data/products.json to the Supabase "products" table.
// Only rows that are missing in the table or whose name, article no., category, price,
// unit, description or image differ are upserted. Nothing is deleted, and rows that exist
// only in the table (e.g. custom items added in the app) are left alone.
//
// Usage: node scripts/sync_products_to_supabase.js [--prefix noorbhoy_,polimise_] [--dry-run]
const fs = require('fs');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

const ROOT = path.join(__dirname, '..');
const envPath = path.join(ROOT, '.env.local');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf-8').split('\n')) {
    const t = line.trim();
    const i = t.indexOf('=');
    if (t && !t.startsWith('#') && i > 0 && !process.env[t.slice(0, i).trim()]) process.env[t.slice(0, i).trim()] = t.slice(i + 1).trim();
  }
}
const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const prefixes = (arg('--prefix') || '').split(',').filter(Boolean);
const dryRun = process.argv.includes('--dry-run');

function toRow(p) {
  return {
    id: String(p.id),
    article_no: String(p.articleNo || ''),
    name: p.name,
    category: p.category,
    mrp: Number(p.mrp) || 0,
    unit: p.unit || 'No',
    description: p.description || '',
    image: p.image || '',
  };
}

async function fetchAll() {
  const rows = new Map();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('products')
      .select('id,article_no,name,category,mrp,unit,description,image').order('id').range(from, from + 999);
    if (error) throw error;
    data.forEach((r) => rows.set(r.id, r));
    if (data.length < 1000) return rows;
  }
}

function differs(a, b) {
  return ['article_no', 'name', 'category', 'unit', 'description', 'image'].some((k) => (a[k] || '') !== (b[k] || ''))
    || Math.abs(Number(a.mrp) - Number(b.mrp)) > 0.005;
}

async function main() {
  const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'products.json'), 'utf-8'))
    .filter((p) => !prefixes.length || prefixes.some((x) => String(p.id).startsWith(x)));
  const existing = await fetchAll();
  const changed = catalog.map(toRow).filter((r) => !existing.has(r.id) || differs(r, existing.get(r.id)));
  const inserts = changed.filter((r) => !existing.has(r.id)).length;
  console.log(`Table has ${existing.size} rows. To insert: ${inserts}, to update: ${changed.length - inserts}`);
  if (dryRun) {
    for (const r of changed.filter((x) => existing.has(x.id))) {
      const e = existing.get(r.id);
      console.log(r.id, ['article_no', 'name', 'category', 'mrp', 'unit', 'description', 'image'].filter((k) => k === 'mrp' ? Math.abs(Number(e.mrp) - r.mrp) > 0.005 : (e[k] || '') !== (r[k] || '')).join(','));
    }
    return;
  }
  for (let i = 0; i < changed.length; i += 200) {
    const { error } = await supabase.from('products').upsert(changed.slice(i, i + 200), { onConflict: 'id' });
    if (error) throw error;
    console.log(`  upserted ${Math.min(i + 200, changed.length)}/${changed.length}`);
  }
  const after = await fetchAll();
  console.log(`Done. Table now has ${after.size} rows.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
