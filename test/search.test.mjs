import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';

const {meloxPlugin: plugin} = vm.runInNewContext(
  readFileSync(new URL('../src/index.js', import.meta.url), 'utf8') + '\n globalThis',
);

test('search signs the UTF-8 query and preserves track identity and pagination', async () => {
  const device = 'abc123'.repeat(5) + 'ab';
  const hash = 'abcdef0123456789'.repeat(2);
  const result = await plugin.search('中文 & plus', 2, 30, {
    storage: {get: async () => device},
    http: {request: async request => {
      const url = new URL(request.url);
      assert.equal(url.origin, 'https://gateway.kugou.com');
      const params = Object.fromEntries(url.searchParams);
      assert.equal(params.keyword, '中文 & plus');
      assert.equal(params.page, '2');
      assert.equal(params.pagesize, '20');
      const signature = params.signature;
      delete params.signature;
      const salt = 'LnT6xpN3khm36zse0QzvmgTZ3waWdRSA';
      const unsigned = Object.keys(params).sort().map(key => `${key}=${params[key]}`).join('');
      assert.equal(signature, createHash('md5').update(salt + unsigned + salt).digest('hex'));
      return {status: 200, body: JSON.stringify({status: 1, data: {
        total: 45, lists: [{FileHash: hash, SongName: 'Song', Duration: 200, SingerName: 'Artist',
          album_info: { album_name: 'Album', album_id: '987' }, HQFileSize: '12', SQFileSize: '22', MixSongID: '9007199254740993'}],
      }})};
    }},
  });
  assert.equal(result.items[0].id, hash.toUpperCase());
  assert.equal(result.items[0].durationMs, 200000);
  assert.equal(result.items[0].album.id, '987');
  assert.equal(result.items[0].albumTrackId, '9007199254740993');
  assert.equal(result.items[0].bestQuality, 'lossless');
  assert.equal(result.items[0].bestBitrate, 1000000);
  assert.equal(result.hasMore, true);
});


test('search preserves grouped versions and rejects a window that cannot fit', async () => {
  const first = 'a'.repeat(32);
  const alternate = 'b'.repeat(32);
  const grouped = { FileHash: first, SongName: 'Main', MixSongID: '1', grp: [
    { FileHash: first, SongName: 'Duplicate', MixSongID: '99' },
    { FileHash: alternate, SongName: 'Alternate', MixSongID: '2' },
  ] };
  const host = {
    storage: { get: async () => 'a'.repeat(32) },
    http: { request: async () => ({ status: 200, body: JSON.stringify({ status: 1, data: { lists: [grouped], total: 1 } }) }) },
  };
  const page = await plugin.search('Song', 1, 2, host);
  assert.deepEqual(Array.from(page.items, track => track.id), [first.toUpperCase(), alternate.toUpperCase()]);
  assert.deepEqual(Array.from(page.items, track => track.albumTrackId), ['1', '2']);
  await assert.rejects(plugin.search('Song', 1, 1, host), { code: 'UNSUPPORTED_OPERATION' });
});
