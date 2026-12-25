'use strict';
// [담기]한 링크의 제목·썸네일을 받지 않고 읽어 온다. 서버 없이 앱이 직접 읽는다.
// YouTube·Vimeo·TikTok은 공식 oEmbed, 그 밖의 페이지는 og:title·og:image를 읽는다.
const { videoSource } = require('./video-source');

const dns = require('dns').promises;
const net = require('net');

const MAX_HTML = 1024 * 1024; // 페이지 앞부분 1MB면 <head>는 충분하다
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';

// 내 PC·공유기 같은 내부 주소는 읽지 않는다(확장이 보낸 링크로 내부망을 두드리지 못하게)
function isPrivateHost(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h); // IPv6 모양으로 적은 IPv4(::ffff:7f00:1 = 127.0.0.1)
  if (mapped) { const [a, b] = [parseInt(mapped[1], 16), parseInt(mapped[2], 16)]; return isPrivateHost([a >> 8, a & 255, b >> 8, b & 255].join('.')); }
  if (/^::ffff:\d+\./.test(h)) return isPrivateHost(h.slice(7));
  return h === 'localhost' || h.endsWith('.localhost') || /^0\./.test(h) || h === '::' || h === '::1' || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h) || /^(22[4-9]|23\d|24\d|25[0-5])\./.test(h) || h.endsWith('.local')
    || /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe[89ab][0-9a-f]:/.test(h);
}
// 이름은 평범해도 내부 IP로 풀리는 도메인이 있다. 실제로 어디로 가는지 풀어 보고 판단한다.
// ponytail: 확인한 직후 DNS 답을 바꾸는 공격까지는 못 막는다. 응답은 제목·그림 주소로만 쓰인다.
async function assertPublic(url, lookup) {
  const u = new URL(url), host = u.hostname.replace(/^\[|\]$/g, '');
  if (!/^https?:$/.test(u.protocol) || isPrivateHost(host)) throw new Error('내부 주소');
  if (net.isIP(host)) return;
  if ((await lookup(host, { all: true })).some((a) => isPrivateHost(a.address))) throw new Error('내부 주소');
}

const decode = (s) => String(s || '')
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/\s+/g, ' ').trim();

/** HTML에서 제목·대표 그림·영상 파일 주소를 뽑는다(순수 함수 — 시험용) */
function parseMeta(html, baseUrl) {
  const head = String(html || '').slice(0, MAX_HTML);
  const metas = {};
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const key = (tag.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i) || [])[1];
    const val = (tag.match(/\bcontent\s*=\s*"([^"]*)"/i) || tag.match(/\bcontent\s*=\s*'([^']*)'/i) || [])[1];
    if (key && val != null && !(key.toLowerCase() in metas)) metas[key.toLowerCase()] = decode(val);
  }
  const abs = (u) => { if (!u) return null; try { const x = new URL(u, baseUrl); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; } };
  const title = metas['og:title'] || metas['twitter:title'] || decode((head.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]) || null;
  const thumb = abs(metas['og:image'] || metas['og:image:url'] || metas['twitter:image'] || metas['twitter:image:src']);
  const vid = abs(metas['og:video:secure_url'] || metas['og:video:url'] || metas['og:video']);
  return { title: title ? title.slice(0, 200) : null, thumb, videoUrl: vid && videoSource(vid) ? vid : null };
}

async function getText(url, { fetchImpl, lookup }, accept) {
  const signal = AbortSignal.timeout(8000);
  let r;
  for (let hop = 0; ; hop++) { // 넘겨주는 주소도 요청을 보내기 전에 하나씩 확인한다
    await assertPublic(url, lookup);
    r = await fetchImpl(url, { headers: { 'user-agent': UA, accept, 'accept-language': 'ko,en;q=0.8' }, redirect: 'manual', signal });
    const next = r.status >= 300 && r.status < 400 && r.headers && r.headers.get('location');
    if (!next) break;
    if (hop >= 5) throw new Error('주소를 너무 많이 넘겨줘요');
    url = new URL(next, url).href;
  }
  if (!r.ok) throw new Error('HTTP ' + r.status);
  // 너무 큰 페이지는 앞부분만 읽는다
  const reader = r.body && r.body.getReader ? r.body.getReader() : null;
  if (!reader) return { text: (await r.text()).slice(0, MAX_HTML), url };
  const chunks = []; let n = 0;
  while (n < MAX_HTML) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); n += value.length; }
  try { reader.cancel(); } catch {}
  return { text: Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8'), url };
}

/**
 * @returns {Promise<{title:string|null, thumb:string|null, playUrl:string|null}>}
 *  playUrl: 바로 재생할 수 있는 주소(틱톡 짧은 주소를 풀었거나, 페이지에 영상 파일이 걸려 있으면)
 */
async function fetchMeta(url, fetchImpl = fetch, lookup = dns.lookup) {
  const web = { fetchImpl, lookup };
  let u;
  try { u = new URL(url); } catch { return { title: null, thumb: null, playUrl: null }; }
  if (!/^https?:$/.test(u.protocol) || isPrivateHost(u.hostname)) return { title: null, thumb: null, playUrl: null };
  const vs = videoSource(url);
  const host = u.hostname.replace(/^(www|m)\./, '');
  const oembed = vs && vs.kind === 'youtube' ? `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`
    : vs && vs.kind === 'vimeo' ? `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(url)}`
    : /(^|\.)tiktok\.com$/.test(host) ? `https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}` : null;
  if (oembed) {
    try {
      const j = JSON.parse((await getText(oembed, web, 'application/json')).text);
      const id = /^\d{8,}$/.test(j.embed_product_id || '') ? j.embed_product_id : null;
      return {
        title: j.title ? decode(j.title).slice(0, 200) : null,
        thumb: (vs && vs.thumb) || (/^https:\/\//.test(j.thumbnail_url || '') ? j.thumbnail_url : null),
        playUrl: !vs && id ? `https://www.tiktok.com/video/${id}` : null,
      };
    } catch { if (vs) return { title: null, thumb: vs.thumb, playUrl: null }; }
  }
  try {
    const page = await getText(url, web, 'text/html,application/xhtml+xml');
    const m = parseMeta(page.text, page.url); // 상대 주소는 마지막에 도착한 페이지 기준
    return { title: m.title, thumb: m.thumb, playUrl: m.videoUrl };
  } catch { return { title: null, thumb: null, playUrl: null }; }
}

module.exports = { fetchMeta, parseMeta, isPrivateHost };
