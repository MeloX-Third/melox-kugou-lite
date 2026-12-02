/* SPDX-License-Identifier: GPL-3.0-only */
(() => {
  const shifts = [[7,12,17,22], [5,9,14,20], [4,11,16,23], [6,10,15,21]];
  const constants = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32));
  function md5Ascii(input) {
    const length = input.length;
    const words = new Uint32Array(Math.ceil((length + 9) / 64) * 16);
    for (let i = 0; i < length; i++) words[i >>> 2] |= input.charCodeAt(i) << ((i % 4) * 8);
    words[length >>> 2] |= 128 << ((length % 4) * 8);
    words[words.length - 2] = length * 8;
    let state = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
    for (let offset = 0; offset < words.length; offset += 16) {
      let [a, b, c, d] = state;
      for (let i = 0; i < 64; i++) {
        const round = i >>> 4;
        let value, index;
        switch (round) {
          case 0: value = (b & c) | (~b & d); index = i; break;
          case 1: value = (d & b) | (~d & c); index = (5 * i + 1) % 16; break;
          case 2: value = b ^ c ^ d; index = (3 * i + 5) % 16; break;
          default: value = c ^ (b | ~d); index = (7 * i) % 16;
        }
        const sum = (a + value + constants[i] + words[offset + index]) | 0;
        const shift = shifts[round][i % 4];
        [a, b, c, d] = [d, (b + ((sum << shift) | (sum >>> (32 - shift)))) | 0, b, c];
      }
      state = state.map((value, i) => (value + [a, b, c, d][i]) | 0);
    }
    return state.map(value => [0, 8, 16, 24].map(shift => ((value >>> shift) & 255).toString(16).padStart(2, '0')).join('')).join('');
  }
  const salt = 'LnT6xpN3khm36zse0QzvmgTZ3waWdRSA';
  const list = value => Array.isArray(value) ? value : [];
  const label = value => typeof value === 'string' ? value.trim() : '';
  const first = (...values) => values.map(label).find(Boolean) ?? '';
  function track(item) {
    const hash = first(item?.FileHash, item?.Hash, item?.hash, item?.filehash, item?.audio_info?.hash).toUpperCase();
    if (!/^[A-F0-9]{32}$/.test(hash)) return null;
    const title = first(item.SongName, item.songname, item.AudioName, item.audio_name, item.FileName, item.filename, item.name, item.audio_info?.name);
    if (!title) return null;
    const singer = first(item.SingerName, item.singername, item.SingerName2, item.author_name, item.AuthorName);
    const album = first(item.AlbumName, item.album_name, item.albumname, item.album_info?.album_name);
    const duration = Number(item.Duration ?? item.duration ?? item.time_length ?? item.timelen ?? item.audio_info?.timelength);
    const durationMs = Math.round(duration > 10000 ? duration : duration * 1000);
    const artists = singer.split(/\s*[、/&,;；]\s*/).filter(Boolean).slice(0, 32);
    return {
      id: hash, title: title.slice(0, 1024), artists: (artists.length ? artists : ['未知歌手']).map(name => ({ name: name.slice(0, 512) })),
      ...(album ? { album: { name: album.slice(0, 1024) } } : {}),
      ...(durationMs > 0 && durationMs <= 86400000 ? { durationMs } : {}),
    };
  }

  // Kugou's PC LRC endpoint returns base64-encoded UTF-8.
  function decodeLyric(value) {
    if (typeof value !== 'string' || !value) return '';
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const encoded = value.replace(/\s/g, '').replace(/=+$/, '');
    if (!/^[A-Za-z0-9+/]*$/.test(encoded) || encoded.length % 4 === 1) return '';
    let pending = 0;
    let bits = 0;
    const bytes = [];
    for (const char of encoded) {
      pending = (pending << 6) | alphabet.indexOf(char);
      bits += 6;
      if (bits < 8) continue;
      bits -= 8;
      bytes.push('%' + ((pending >>> bits) & 255).toString(16).padStart(2, '0'));
    }
    try { return decodeURIComponent(bytes.join('')); } catch (_) { return ''; }
  }

  function parseLrc(raw) {
    const offset = Number(/^\[offset:([+-]?\d+)\]/im.exec(raw)?.[1] ?? 0);
    const lines = [];
    for (const row of raw.split(/\r?\n/)) {
      const prefix = /^(?:\[\d{1,4}:\d{2}(?:\.\d{1,3})?\])+/.exec(row)?.[0];
      if (!prefix) continue;
      const text = row.slice(prefix.length).trim().slice(0, 4096);
      if (!text) continue;
      for (const stamp of prefix.matchAll(/\[(\d+):(\d{2})(?:\.(\d{1,3}))?\]/g)) {
        const timeMs = Math.max(0, (+stamp[1] * 60 + +stamp[2]) * 1000 + Number((stamp[3] ?? '').padEnd(3, '0')) + offset);
        if (timeMs <= 86400000) lines.push({ timeMs, text });
      }
    }
    return lines.sort((a, b) => a.timeMs - b.timeMs).slice(0, 2000);
  }

  async function lyricRequest(host, path, params) {
    const query = Object.entries(params).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');
    const response = await host.http.request({ url: `https://lyrics.kugou.com/${path}?${query}`, headers: { Accept: 'application/json' } });
    if (response.status === 429) throw { code: 'RATE_LIMITED' };
    if (response.status < 200 || response.status >= 300) throw { code: 'NETWORK_REQUEST_FAILED' };
    const payload = JSON.parse(response.body);
    if (![1, 200].includes(Number(payload.status ?? 1)) || Number(payload.error_code ?? 0) !== 0) {
      throw { code: 'NETWORK_REQUEST_FAILED' };
    }
    return payload;
  }

  const playbackHosts = /^(?:https?):\/\/(fsandroid\.tx\.kugou\.com|fsmobile\.kugou\.com)(\/[^\s\\\x00-\x1f]+)$/i;

  async function guestPlayback(item, quality, host) {
    const hash = typeof item.id === 'string' ? item.id.toLowerCase() : '';
    if (!/^[0-9a-f]{32}$/.test(hash)) return { type: 'unavailable' };
    const tiers = quality === 'standard' ? ['128'] : quality === 'high' ? ['hq', '128'] : ['sq', 'hq', '128'];
    const key = md5Ascii(hash + 'kgcloudv2');
    for (const br of tiers) {
      const response = await host.http.request({
        url: `https://trackercdn.kugou.com/i/v2/?key=${key}&hash=${hash}&br=${br}&appid=1005&pid=2&cmd=25&behavior=play`,
        headers: { Accept: 'application/json, text/plain, */*' },
      });
      if (response.status === 429) throw { code: 'RATE_LIMITED' };
      if (response.status !== 200) throw { code: 'NETWORK_REQUEST_FAILED' };
      const result = JSON.parse(response.body);
      if (Number(result.status) !== 1) continue;
      const bitrate = Number(result.bitRate);
      const size = Number(result.fileSize);
      const reportedDuration = Number(result.timeLength) * 1000;
      if (item.durationMs > 0 && (
        (reportedDuration > 0 && reportedDuration < item.durationMs * 0.8) ||
        (size > 0 && size * 8000 / (bitrate > 0 ? bitrate : 128000) < item.durationMs * 0.8)
      )) continue;
      const candidates = Array.isArray(result.url) ? result.url : [result.url];
      const destination = candidates.map(value => typeof value === 'string' && playbackHosts.exec(value)).find(Boolean);
      if (!destination) continue;
      const format = String(result.extName ?? '').toLowerCase();
      if (!['mp3', 'flac', 'm4a', 'aac', 'ogg', 'wav'].includes(format)) continue;
      return { type: 'playable', url: `https://${destination[1].toLowerCase()}${destination[2]}`, format,
        actualQuality: format === 'flac' ? 'lossless' : bitrate >= 256000 ? 'high' : 'standard',
        ...(Number.isSafeInteger(bitrate) && bitrate > 0 ? { bitrate } : {}) };
    }
    return { type: 'unavailable' };
  }

  globalThis.meloxPlugin = {
    resolvePlayback: guestPlayback,
    async search(query, page, pageSize, host) {
      const empty = { items: [], page, pageSize, hasMore: false };
      if (!query.trim()) return empty;
      const size = Math.min(pageSize, 20);
      let mid = await host.storage.get('device-mid');
      if (!/^[a-f0-9]{32}$/.test(mid ?? '')) {
        mid = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
        await host.storage.set('device-mid', mid);
      }
      const params = {
        dfid: '-', mid, uuid: '-', appid: '3116', clientver: '201', clienttime: String(Math.floor(Date.now() / 1000)),
        keyword: query.trim(), page: String(page), pagesize: String(size), platform: 'AndroidFilter',
        iscorrection: '1', privilegefilter: '0', area_code: '1', dopicfull: '1',
      };
      const unsigned = salt + Object.keys(params).sort().map(key => `${key}=${params[key]}`).join('') + salt;
      const utf8 = encodeURIComponent(unsigned).replace(/%([a-f0-9]{2})/gi, (_, byte) => String.fromCharCode(parseInt(byte, 16)));
      params.signature = md5Ascii(utf8);
      const search = Object.entries(params).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');
      const response = await host.http.request({ url: `https://gateway.kugou.com/v2/search/song?${search}`, headers: {
        'User-Agent': 'Android15-1070-11440-46-0-DiscoveryDRADProtocol-wifi', Accept: 'application/json',
        'x-router': 'complexsearch.kugou.com', dfid: '-', mid, clienttime: params.clienttime,
      } });
      if (response.status === 429) throw { code: 'RATE_LIMITED' };
      if (response.status === 401 || response.status === 403) throw { code: 'LOGIN_REQUIRED' };
      if (response.status < 200 || response.status >= 300) throw { code: 'NETWORK_REQUEST_FAILED' };
      const root = JSON.parse(response.body);
      if (Number(root.status ?? 1) === 0 || Number(root.error_code ?? 0) !== 0) throw { code: 'PLUGIN_ERROR' };
      const data = root.data ?? root;
      const rows = list(data.lists ?? data.list ?? data.info).slice(0, size);
      const items = [...new Map(rows.map(track).filter(Boolean).map(item => [item.id, item])).values()];
      const total = Number(data.total ?? data.total_count ?? data.totalnum ?? data.count);
      const known = Number.isSafeInteger(total) && total >= 0;
      return { ...empty, items, ...(known ? { total } : {}), hasMore: rows.length > 0 && (known ? page * size < total : rows.length === size) };
    },
    async lyrics(item, host) {
      if (typeof item.id !== 'string' || !/^[a-f0-9]{32}$/i.test(item.id)) return { lines: [] };
      const found = await lyricRequest(host, 'search', {
        ver: 1, client: 'pc', man: 'no', hash: item.id,
      });
      const candidate = list(found.candidates ?? found.data?.candidates).find(entry =>
        /^\d+$/.test(String(entry?.id)) && typeof entry.accesskey === 'string' && entry.accesskey.length > 0);
      if (!candidate) return { lines: [] };
      const downloaded = await lyricRequest(host, 'download', {
        ver: 1, client: 'pc', id: candidate.id, accesskey: candidate.accesskey, fmt: 'lrc', charset: 'utf8',
      });
      return { lines: parseLrc(decodeLyric(downloaded.content ?? downloaded.data?.content)) };
    },
  };
})();
