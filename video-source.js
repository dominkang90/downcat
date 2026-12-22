'use strict';
// 링크를 "받지 않고 바로 볼 수 있는" 재생 주소로 바꾼다(클립포켓 src/lib/video.ts에서 옮김).
// 각 사이트가 공식으로 허용하는 퍼 가기 플레이어만 쓴다. 인스타그램·X는 퍼 가기 재생을 막아 넣지 않는다.
// 메인 프로세스(require)와 화면(<script>, window.VideoSource) 양쪽에서 쓴다.
(function (root) {
  const q = (o) => new URLSearchParams(o).toString();

  function youtubeId(url) {
    const s = String(url || '').trim();
    for (const p of [/youtu\.be\/([\w-]{11})/, /[?&]v=([\w-]{11})/, /youtube(?:-nocookie)?\.com\/(?:shorts|embed|live|v)\/([\w-]{11})/]) {
      const m = s.match(p);
      if (m) return m[1];
    }
    return null;
  }

  /**
   * @returns {{kind:'youtube'|'tiktok'|'vimeo'|'file', id:string, vertical:boolean, thumb:string|null,
   *            embed:(o:{mute:boolean, controls:boolean})=>string} | null}
   */
  function videoSource(url) {
    let u;
    try { u = new URL(String(url || '').trim()); } catch { return null; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const host = u.hostname.replace(/^(www|m)\./, '');

    const yt = /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/.test(host) ? youtubeId(u.href) : null;
    if (yt) return {
      kind: 'youtube', id: yt, vertical: /\/shorts\//.test(u.pathname),
      thumb: `https://i.ytimg.com/vi/${yt}/hqdefault.jpg`,
      embed: ({ mute, controls }) => `https://www.youtube-nocookie.com/embed/${yt}?${q({
        autoplay: '1', mute: mute ? '1' : '0', playsinline: '1', controls: controls ? '1' : '0',
        loop: '1', playlist: yt, modestbranding: '1', rel: '0', hl: 'ko',
      })}`,
    };

    // 틱톡 공식 퍼 가기 플레이어 — tiktok.com/@아이디/video/숫자
    const tt = /(^|\.)tiktok\.com$/.test(host) ? (u.pathname.match(/\/video\/(\d{8,})/) || [])[1] : null;
    if (tt) return {
      kind: 'tiktok', id: tt, vertical: true, thumb: null,
      embed: ({ mute, controls }) => `https://www.tiktok.com/player/v1/${tt}?${q({
        autoplay: '1', muted: mute ? '1' : '0', loop: '1', controls: controls ? '1' : '0',
        progress_bar: controls ? '1' : '0', play_button: controls ? '1' : '0', volume_control: controls ? '1' : '0',
        fullscreen_button: '0', music_info: '0', description: '0', rel: '0', native_context_menu: '0', closed_caption: '0',
      })}`,
    };

    // 비메오 — vimeo.com/숫자
    const vm = host === 'vimeo.com' || host === 'player.vimeo.com' ? (u.pathname.match(/(?:^|\/)(\d{6,})(?:\/|$)/) || [])[1] : null;
    if (vm) return {
      kind: 'vimeo', id: vm, vertical: false, thumb: null,
      embed: ({ mute, controls }) => `https://player.vimeo.com/video/${vm}?${q({
        autoplay: '1', muted: mute ? '1' : '0', loop: '1', playsinline: '1', controls: controls ? '1' : '0',
        dnt: '1', title: '0', byline: '0', portrait: '0',
      })}`,
    };

    // 영상 파일 링크(mp4·webm·mov·m4v)는 그대로 재생한다
    if (/\.(mp4|webm|mov|m4v)$/i.test(u.pathname)) return { kind: 'file', id: u.href, vertical: false, thumb: null, embed: () => u.href };
    return null;
  }

  const api = { videoSource, youtubeId };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VideoSource = api;
})(typeof window !== 'undefined' ? window : globalThis);
