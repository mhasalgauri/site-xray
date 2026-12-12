api/fetch.js
const dns = require('dns').promises;
const net = require('net');
const priv = ip => net.isIPv4(ip)
? /^(0|10|127|169\.254|192\.168|192\.0\.0|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])|22[4-9]|2[3-5]\d)\.
/.test(ip)
: !/^[23]/.test(ip) || /^(2001:(0?db8|0{0,4}:)|2002:|3fff:)/i.test(ip); // IPv6: only global addresses (no documentation, T
eredo or 6to4 ranges)
async function get(link, limit) {
let url = new URL(link), r;
for (let i = 0; i < 4; i++) {
if (!/^https?:$/.test(url.protocol) || url.port || url.username || url.password) throw new Error('Link not allowed');
const ips = await dns.lookup(url.hostname.replace(/^\[|\]$/g, ''), { all: true });
if (ips.some(x => priv(x.address))) throw new Error('Private address not allowed');
r = await fetch(url, { redirect: 'manual', headers: { 'user-agent': 'Mozilla/5.0 (compatible; SiteXRay/1.0)', accept: '*/
*' }, signal: AbortSignal.timeout(6000) });
const next = r.headers.get('location');
if (r.status < 300 || r.status >= 400 || !next) break;
url = new URL(next, url);
}
if (!r.ok) throw new Error('The site returned ' + r.status);
const chunks = []; let size = 0;
for await (const c of r.body) {
size += c.length;
if (size > limit) throw new Error('File too large');
chunks.push(c);
}
return { url: url.href, text: Buffer.concat(chunks).toString('utf8') };
}
module.exports = async (req, res) => {
res.setHeader('Cache-Control', 'no-store');
res.setHeader('X-Content-Type-Options', 'nosniff');
if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
try {
const link = String(req.query.url || '');
if (!link || link.length > 2000) throw new Error('Link not allowed');
const page = await get(link, 1e6);
const found = [...page.text.matchAll(/<(?:script\b[^>]*?\bsrc|link\b[^>]*?\bhref)\s*=\s*["']([^"']+)["']/gi)]
.map(m => { try { return new URL(m[1].replace(/&amp;/g, '&'), page.url) } catch { return null } })
.filter(u => u && /\.(m?js|css)$/i.test(u.pathname)).map(u => u.href);
const all = [...new Set(found)];
const got = await Promise.allSettled(all.slice(0, 15).map(u => get(u, 8e5)));
let total = page.text.length;
const assets = got.filter(g => g.status === 'fulfilled').map(g => g.value)
.filter(f => (total += f.text.length) < 3e6);
res.status(200).json({ code: page.text, assets, skipped: all.length - assets.length });
} catch (e) {
// Only show our own messages; hide internal errors (DNS, network) from the caller.
const safe = /^(Link not allowed|Private address not allowed|The site returned \d+|File too large)$/.test(e.message);
res.status(400).json({ error: safe ? e.message : 'Could not fetch this link' });
}
};
