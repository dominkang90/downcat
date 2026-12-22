'use strict';
// [담기]한 링크의 제목·썸네일을 받지 않고 읽어 온다. 서버 없이 앱이 직접 읽는다.
// YouTube·Vimeo·TikTok은 공식 oEmbed, 그 밖의 페이지는 og:title·og:image를 읽는다.
const { videoSource } = require('./video-source');

const MAX_HTML = 1024 * 1024; // 페이지 앞부분 1MB면 <head>는 충분하다
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';

// 내 PC·공유기 같은 내부 주소는 읽지 않는다(확장이 보낸 링크로 내부망을 두드리지 못하게)
function isPrivateHost(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h.endsWith('.localhost') || h === '0.0.0.0' || h === '::1' || h.endsWith('.local')
    || /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe80:/.test(h);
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

async function getText(url, fetchImpl, accept) {
  const r = await fetchImpl(url, { headers: { 'user-agent': UA, accept, 'accept-language': 'ko,en;q=0.8' }, redirect: 'follow', signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  if (r.url) { try { if (isPrivateHost(new URL(r.url).hostname)) throw new Error('내부 주소'); } catch (e) { if (e.message === '내부 주소') throw e; } }
  // 너무 큰 페이지는 앞부분만 읽는다
  const reader = r.body && r.body.getReader ? r.body.getReader() : null;
  if (!reader) return (await r.text()).slice(0, MAX_HTML);
  const chunks = []; let n = 0;
  while (n < MAX_HTML) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); n += value.length; }
  try { reader.cancel(); } catch {}
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

/**
 * @returns {Promise<{title:string|null, thumb:string|null, playUrl:string|null}>}
 *  playUrl: 바로 재생할 수 있는 주소(틱톡 짧은 주소를 풀었거나, 페이지에 영상 파일이 걸려 있으면)
 */
async function fetchMeta(url, fetchImpl = fetch) {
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
      const j = JSON.parse(await getText(oembed, fetchImpl, 'application/json'));
      const id = /^\d{8,}$/.test(j.embed_product_id || '') ? j.embed_product_id : null;
      return {
        title: j.title ? decode(j.title).slice(0, 200) : null,
        thumb: (vs && vs.thumb) || (/^https:\/\//.test(j.thumbnail_url || '') ? j.thumbnail_url : null),
        playUrl: !vs && id ? `https://www.tiktok.com/video/${id}` : null,
      };
    } catch { if (vs) return { title: null, thumb: vs.thumb, playUrl: null }; }
  }
  try {
    const m = parseMeta(await getText(url, fetchImpl, 'text/html,application/xhtml+xml'), url);
    return { title: m.title, thumb: m.thumb, playUrl: m.videoUrl };
  } catch { return { title: null, thumb: null, playUrl: null }; }
}

module.exports = { fetchMeta, parseMeta, isPrivateHost };
