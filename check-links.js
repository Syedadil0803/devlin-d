// Check every link in the site's HTML files. No installs needed.
//
// Run from the site folder:
//   node check-links.js                         whole site: broken links, pages nothing links to,
//                                               and the same link text going to different places
//   node check-links.js products/carpets.html   one page: what it links to, and what links to it
//   node check-links.js --all                   every page, one after another
// Do not upload this file to the server.

const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
const SKIP = /^(https?:|\/\/|mailto:|tel:|javascript:|data:|#|sms:|whatsapp:)/i;
const IGNORE_DIRS = new Set([".git", ".vscode", "node_modules"]);
const rel = (f) => path.relative(ROOT, f);

// 1. Find every .html page
function findPages(dir) {
  let out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory() && !IGNORE_DIRS.has(e.name)) out = out.concat(findPages(full));
    else if (e.name.endsWith(".html")) out.push(full);
  }
  return out;
}

// 2. Pull every link out of a page (comments and code inside <script> ignored)
function findLinks(html) {
  html = html.replace(/<!--[\s\S]*?-->/g, "").replace(/(<script\b[^>]*>)[\s\S]*?<\/script>/gi, "$1</script>");
  const links = [];
  const attr = /\s(href|src|data-src|poster|action|srcset|data-srcset)\s*=\s*("([^"]*)"|'([^']*)')/gi;
  let m;
  while ((m = attr.exec(html))) {
    const name = m[1].toLowerCase();
    const value = (m[3] ?? m[4]).trim();
    if (!value) continue;
    if (name.includes("srcset")) value.split(",").forEach((p) => p.trim() && links.push(p.trim().split(/\s+/)[0]));
    else links.push(value);
  }
  const url = /url\(\s*['"]?([^'")]+)/gi;
  while ((m = url.exec(html))) links.push(m[1].trim());
  return links;
}

// 3. Work out which file a link points to, the same way the browser does
function target(page, link) {
  let p = link.split(/[?#]/)[0];
  if (!p) return null;
  try { p = decodeURIComponent(p); } catch {}
  const base = p.startsWith("/") ? ROOT : path.dirname(page);
  let full = path.normalize(path.join(base, p.replace(/^\/+/, "")));
  if (fs.existsSync(full) && fs.statSync(full).isDirectory()) full = path.join(full, "index.html");
  return full;
}

const pages = findPages(ROOT).sort();
const broken = [];
const linkedTo = new Set();
const edges = []; // [fromPage, toPage]

for (const page of pages) {
  for (const link of findLinks(fs.readFileSync(page, "utf8"))) {
    if (SKIP.test(link) || link.includes("{{")) continue;
    const t = target(page, link);
    if (!t) continue;
    linkedTo.add(t);
    if (t.endsWith(".html") && !edges.some(([a, b]) => a === page && b === t)) edges.push([page, t]);
    if (!fs.existsSync(t)) broken.push([rel(page), link]);
  }
}

function showPage(me) {
  console.log(`${rel(me)} links to:`);
  edges.filter(([a]) => a === me).forEach(([, b]) => console.log(`  ${fs.existsSync(b) ? "OK    " : "BROKEN"}  ${rel(b)}`));
  console.log(`${rel(me)} is linked from:`);
  const from = edges.filter(([, b]) => b === me);
  from.forEach(([a]) => console.log(`  ${rel(a)}`));
  if (!from.length) console.log("  (nothing links here)");
  console.log("");
}

const arg = process.argv[2];
if (arg === "--all") pages.forEach(showPage);
else if (arg) {
  const me = path.normalize(path.join(ROOT, arg));
  if (!fs.existsSync(me)) { console.log(`No such page: ${arg}`); process.exit(1); }
  showPage(me);
}

// 4. Wrong links: the same link text should go to the same place on every page
const byText = new Map(); // text -> Map(destination -> [pages])
for (const page of pages) {
  const html = fs.readFileSync(page, "utf8").replace(/<!--[\s\S]*?-->/g, "");
  for (const m of html.matchAll(/<a\b[^>]*\shref\s*=\s*["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const text = m[2].replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
    const href = m[1].trim();
    if (!text || /^(#|mailto:|tel:|javascript:)/i.test(href)) continue;
    // other websites: compare the site only (each store's own map/WhatsApp link is fine)
    let dest;
    if (SKIP.test(href)) { try { dest = new URL(href, "https://x").host; } catch { dest = href; } }
    else dest = "/" + rel(target(page, href) || page);
    if (!byText.has(text)) byText.set(text, new Map());
    const d = byText.get(text);
    if (!d.has(dest)) d.set(dest, []);
    d.get(dest).push(rel(page));
  }
}
let mixed = 0;
for (const [text, dests] of byText) {
  if (dests.size < 2 || /^(read more|learn more|view more|more|view|details)$/i.test(text)) continue;
  mixed++;
  console.log(`MIXED  "${text}" goes to ${dests.size} different places:`);
  for (const [dest, from] of dests) console.log(`    ${dest}   (${from.length} pages, e.g. ${from[0]})`);
}

broken.forEach(([page, link]) => console.log(`BROKEN  ${page}  ->  ${link}`));
const orphans = pages.filter((p) => !linkedTo.has(p) && !p.endsWith("index.html")).map(rel);
orphans.forEach((o) => console.log(`NOT LINKED FROM ANY PAGE  ${o}`));
console.log(`\n${pages.length} pages checked, ${broken.length} broken links, ${orphans.length} unlinked pages, ${mixed} mixed links`);
process.exit(broken.length ? 1 : 0);
