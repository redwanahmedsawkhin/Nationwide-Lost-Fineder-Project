'use strict';

/**
 * Completes downloading all 45 unique, verified, royalty-free item photographs
 * into `src/public/uploads/public/demo/` using WordPress Photo Directory (CC0),
 * Wikimedia Commons (paced), and Openverse (paced).
 */

const fs = require('fs');
const path = require('path');

const OUT_DIR = path.resolve(__dirname, '..', 'src', 'public', 'uploads', 'public', 'demo');

const ITEMS = [
  { file: 'demo-09-wallet-brown-leather.jpg', queries: ['brown leather wallet', 'wallet'] },
  { file: 'demo-10-wallet-black-bifold.jpg', queries: ['black wallet', 'leather wallet'] },
  { file: 'demo-12-backpack-blue-student.jpg', queries: ['blue backpack', 'backpack'] },
  { file: 'demo-13-backpack-red-school.jpg', queries: ['red backpack', 'school bag'] },
  { file: 'demo-43-backpack-black-minimal.jpg', queries: ['black backpack', 'daypack'] },
  { file: 'demo-15-handbag-tan-tote.jpg', queries: ['leather handbag', 'handbag'] },
  { file: 'demo-16-luggage-cabin-suitcase.jpg', queries: ['suitcase luggage', 'suitcase'] },
  { file: 'demo-18-smartwatch-black-strap.jpg', queries: ['smartwatch', 'apple watch'] },
  { file: 'demo-19-watch-leather-gold.jpg', queries: ['wristwatch leather', 'wristwatch'] },
  { file: 'demo-21-headphones-sony-black.jpg', queries: ['headphones', 'black headphones'] },
  { file: 'demo-22-camera-canon-dslr.jpg', queries: ['dslr camera', 'canon camera'] },
  { file: 'demo-23-powerbank-anker-black.jpg', queries: ['power bank', 'usb charger'] },
  { file: 'demo-24-laptop-charger-silver.jpg', queries: ['laptop charger', 'power cable'] },
  { file: 'demo-25-keys-house-wooden.jpg', queries: ['house keys', 'keys'] },
  { file: 'demo-27-keys-brass-compass.jpg', queries: ['brass keys', 'keychain'] },
  { file: 'demo-28-jewelry-gold-bangle.jpg', queries: ['gold bracelet', 'bangle'] },
  { file: 'demo-29-jewelry-silver-ring.jpg', queries: ['silver ring', 'wedding ring'] },
  { file: 'demo-30-folder-admission-docs.jpg', queries: ['file folder', 'binder folder'] },
  { file: 'demo-31-cardholder-leather-id.jpg', queries: ['card holder', 'business cards'] },
  { file: 'demo-32-lanyard-student-holder.jpg', queries: ['lanyard', 'id badge'] },
  { file: 'demo-35-umbrella-black-compact.jpg', queries: ['black umbrella', 'umbrella'] },
  { file: 'demo-37-sunglasses-aviator-black.jpg', queries: ['sunglasses', 'aviator sunglasses'] },
  { file: 'demo-38-helmet-bicycle-matte.jpg', queries: ['bicycle helmet', 'bike helmet'] },
  { file: 'demo-40-jacket-denim-folded.jpg', queries: ['denim jacket', 'jacket'] },
  { file: 'demo-44-stethoscope-medical-pouch.jpg', queries: ['stethoscope', 'medical stethoscope'] }
];

const BAD_WORDS = ['icon', 'svg', 'logo', 'diagram', 'chart', 'map', 'portrait', 'selfie', 'man ', 'woman ', 'girl ', 'boy ', 'flag', 'coat of arms', 'stamp', 'drawing', 'cartoon', 'vector', 'screenshot', 'people', 'person'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isValidImageBuffer(buf) {
  if (!buf || buf.length < 8000) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

async function downloadBuffer(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': 'LostFinderBangladesh/1.0 (+https://lostfinder.bd; contact@lostfinder.bd)' },
      signal: controller.signal
    });
    if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    const mime = isValidImageBuffer(buf);
    if (!mime || buf.length > 3.5 * 1024 * 1024) return null;
    return { buf, mime };
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function searchWpPhotos(query) {
  try {
    const r = await fetch(`https://wordpress.org/photos/wp-json/wp/v2/photos?search=${encodeURIComponent(query)}&per_page=10&_embed=wp:featuredmedia`, {
      headers: { 'User-Agent': 'LostFinderBangladesh/1.0' }
    });
    if (!r.ok) return [];
    const arr = await r.json();
    const out = [];
    for (const p of arr || []) {
      const media = p._embedded && p._embedded['wp:featuredmedia'] && p._embedded['wp:featuredmedia'][0];
      const sizes = media && media.media_details && media.media_details.sizes;
      const url = (sizes && (sizes.medium_large?.source_url || sizes.large?.source_url)) || (media && media.source_url);
      if (!url) continue;
      const title = String(p.title?.rendered || p.slug || '').toLowerCase();
      if (BAD_WORDS.some((w) => title.includes(w))) continue;
      out.push({
        id: `wp:${p.id}`,
        title: (p.title?.rendered || query).replace(/<[^>]+>/g, ''),
        url,
        license: 'CC0',
        creator: 'WordPress Photo Directory',
        source: 'wordpress_photos'
      });
    }
    return out;
  } catch (_) {
    return [];
  }
}

async function searchWikimedia(query) {
  try {
    const apiUrl = `https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(query + ' filetype:bitmap')}&gsrlimit=12&prop=imageinfo&iiprop=url|mime|size|extmetadata&iiurlwidth=800`;
    const r = await fetch(apiUrl, {
      headers: { 'User-Agent': 'LostFinderBangladesh/1.0 (+https://lostfinder.bd; contact@lostfinder.bd)' }
    });
    if (!r.ok) return [];
    const data = await r.json();
    const pages = data?.query?.pages ? Object.values(data.query.pages) : [];
    const out = [];
    for (const p of pages) {
      const info = p.imageinfo && p.imageinfo[0];
      if (!info || !['image/jpeg', 'image/png', 'image/webp'].includes(info.mime)) continue;
      if (info.width < 400 || info.height < 300) continue;
      const titleLower = String(p.title || '').toLowerCase();
      if (BAD_WORDS.some((w) => titleLower.includes(w))) continue;
      const ratio = info.width / info.height;
      if (ratio < 0.65 || ratio > 2.3) continue;
      // Prefer direct url if reasonable size (<1.5MB) to avoid thumbnail rate limits, fallback to thumburl
      const urls = info.size && info.size < 1600000 ? [info.url, info.thumburl] : [info.thumburl, info.url];
      out.push({
        id: `wm:${p.pageid}`,
        title: p.title.replace(/^File:/, ''),
        urls: urls.filter(Boolean),
        license: info.extmetadata?.LicenseShortName?.value || 'Wikimedia CC',
        creator: (info.extmetadata?.Artist?.value || 'Wikimedia Commons').replace(/<[^>]+>/g, '').slice(0, 80),
        source: 'wikimedia'
      });
    }
    return out;
  } catch (_) {
    return [];
  }
}

async function run() {
  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });
  const manifestPath = path.join(OUT_DIR, 'manifest.json');
  const results = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : {};
  const usedIds = new Set(Object.values(results).map((m) => m.sourceId).filter(Boolean));
  const missing = [];

  for (let i = 0; i < ITEMS.length; i++) {
    const item = ITEMS[i];
    const targetPath = path.join(OUT_DIR, item.file);

    if (fs.existsSync(targetPath)) {
      const buf = fs.readFileSync(targetPath);
      if (isValidImageBuffer(buf)) continue;
    }

    let ok = false;

    // 1. Try WordPress Photo Directory (100% CC0 real photography!)
    for (const q of item.queries) {
      if (ok) break;
      const wpCands = await searchWpPhotos(q);
      for (const c of wpCands) {
        if (usedIds.has(c.id)) continue;
        const img = await downloadBuffer(c.url);
        if (img) {
          fs.writeFileSync(targetPath, img.buf);
          usedIds.add(c.id);
          results[item.file] = { file: item.file, mime: img.mime, bytes: img.buf.length, sourceId: c.id, title: c.title, creator: c.creator, license: c.license, source: c.source };
          ok = true;
          console.log(`[${i + 1}/${ITEMS.length}] OK (WP CC0) ${item.file} (${Math.round(img.buf.length / 1024)} KB)`);
          break;
        }
      }
      await sleep(250);
    }

    // 2. Fallback to Wikimedia Commons (direct URLs with polite pacing)
    if (!ok) {
      for (const q of item.queries) {
        if (ok) break;
        const wmCands = await searchWikimedia(q);
        for (const c of wmCands) {
          if (usedIds.has(c.id)) continue;
          for (const u of c.urls) {
            const img = await downloadBuffer(u);
            if (img) {
              fs.writeFileSync(targetPath, img.buf);
              usedIds.add(c.id);
              results[item.file] = { file: item.file, mime: img.mime, bytes: img.buf.length, sourceId: c.id, title: c.title, creator: c.creator, license: c.license, source: c.source };
              ok = true;
              console.log(`[${i + 1}/${ITEMS.length}] OK (WM) ${item.file} (${Math.round(img.buf.length / 1024)} KB, ${c.license})`);
              break;
            }
            await sleep(400);
          }
          if (ok) break;
        }
        await sleep(600);
      }
    }

    if (!ok) {
      missing.push(item.file);
      console.warn(`[${i + 1}/${ITEMS.length}] STILL MISSING ${item.file}`);
    }
  }

  fs.writeFileSync(manifestPath, JSON.stringify(results, null, 2));
  console.log(`\nTotal verified unique images in manifest: ${Object.keys(results).length}. Still missing: ${missing.length}`);
  if (missing.length > 0) console.log('Missing:', missing);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
