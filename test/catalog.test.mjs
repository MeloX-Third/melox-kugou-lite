import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
const plugin = vm.runInNewContext(readFileSync(new URL('../src/index.js',import.meta.url),'utf8')+'\nglobalThis.meloxPlugin');
const host = respond => ({storage:{get:async()=> '1'.repeat(32)},http:{request:async req => ({status:200,body:JSON.stringify({data:respond(new URL(req.url),req)})})}});
const row = i => ({audio_hash:'b'.repeat(32),audio_name:'曲'+i,album_audio_id:100+i,duration:205000});
test('wire offsets include invalid rows and do not discard repeated hashes',async()=>{
  const offsets=[];
  const result=await plugin.playlistDetail('abc',2,30,host((u,r)=>{
    if(r.method==='POST') return [{global_collection_id:'abc',listname:'歌单'}];
    const start=Number(u.searchParams.get('begin_idx')); offsets.push(start);
    return {total:61,info:Array.from({length:Math.min(61-start,50)},(_,i)=>i+start===40?{}:row(i+start))};
  }));
  assert.deepEqual(offsets,[0,50]);assert.equal(result.tracks.items.length,29);
  assert.equal(result.tracks.items.at(-1).albumTrackId,'159');assert.equal(result.tracks.items[0].durationMs,205000);
  assert.equal(result.tracks.hasMore,true);
});
test('search and artist details stay on separate allowed origins',async()=>{
  const artist={author_id:7,author_name:'乐队'};
  const h=host((url,req)=>{
    if(url.hostname==='gateway.kugou.com') {
      assert.equal(url.searchParams.get('keyword'),'中 & 文');assert.equal(req.headers['x-router'],'complexsearch.kugou.com');
      return {lists:[artist,artist],total:3};
    }
    assert.equal(url.hostname,'openapi.kugou.com');assert.equal(JSON.parse(req.body).author_id,'7');
    return req.headers['kg-tid']==='36'?artist:{items:[row(1)],total:1};
  });
  assert.equal((await plugin.searchArtists('中 & 文',1,2,h)).items.length,1);
  assert.equal((await plugin.artistDetail('7',1,10,h)).tracks.items[0].title,'曲1');
});
test('check-in page is passive and reward POST is never replayed',async()=>{
  let calls=0;
  const h={account:{id:'opaque'},http:{request:async req=>{
    calls++;assert.equal(req.method,'POST');assert.equal(req.credential,'active');
    assert.equal(new URL(req.url).searchParams.get('receive_day'),'2026-12-19');
    if(calls===1)throw {code:'NETWORK_REQUEST_FAILED'};
    return {status:200,body:JSON.stringify({status:0,error_code:calls===2?131001:20028})};
  }}};
  await plugin.uiPage({},h);assert.equal(calls,0);
  const send=()=>plugin.uiAction({control:'claim',date:'2026-12-19'},h);
  await assert.rejects(send,{code:'NETWORK_REQUEST_FAILED'});assert.equal(calls,1);
  assert.equal((await send()).outcome,'already');assert.equal((await send()).outcome,'restricted');
  await assert.rejects(()=>plugin.uiAction({control:'unknown'},h),{code:'INVALID_ARGUMENT'});assert.equal(calls,3);
});

test('subscription status is read-only, uses the VIP domain and converts milliseconds',async()=>{
  let calls=0;
  const ctx={account:{id:'a'},http:{async request(req){
    calls++;assert.equal(new URL(req.url).hostname,'kugouvip.kugou.com');assert.equal(req.credential,'active');
    assert.equal(req.method??'GET','GET');assert.equal(new URL(req.url).searchParams.get('opt_product_types'),'dvip,qvip');
    return {status:200,body:JSON.stringify({status:1,data:[{vip_type:6,vip_end_time_ms:1999999999000},{can_free_listen:1}]})};
  }}};
  const result=await plugin.subscriptionStatus(ctx);
  assert.deepEqual({...result},{active:true,premium:true,tier:6,expiresAtSeconds:1999999999,freeListen:true});
  await assert.rejects(plugin.uiAction({control:'subscription'},ctx),e=>e.code==='INVALID_ARGUMENT');assert.equal(calls,1);
});

test('album detail requires an operation-bound session, never generic HTTP', async()=>{
  const trap={http:{request(){assert.fail('unexpected HTTP');}}};
  await assert.rejects(plugin.albumDetail('7',1,2,trap),{code:'PERMISSION_DENIED'});
  let calls=0;let tracks={total:2,items:[row(0),row(0)]};
  const ctx={...trap,async catalogRead(op,args){calls++;
    if(op==='album.info') {assert.deepEqual(Object.keys(args),['id']);return {status:200,data:[{album_id:'7',album_name:'Album'}]};}
    assert.equal(op,'album.tracks');assert.deepEqual({...args},{id:'7',page:1,pageSize:2});
    return {status:200,data:tracks};}};
  const got=await plugin.albumDetail('7',1,2,ctx);assert.equal(got.summary.id,'7');
  assert.equal(got.tracks.items.length,2);assert.equal(got.tracks.hasMore,false);
  await assert.rejects(plugin.albumDetail('7',0,2,ctx),{code:'INVALID_ARGUMENT'});
  assert.equal(calls,2);tracks={total:5,items:[]};
  await assert.rejects(plugin.albumDetail('7',1,2,ctx),{code:'CONFLICT'});
  await assert.rejects(plugin.albumDetail('8',1,2,ctx),{code:'NOT_FOUND'});
});

test('wide catalog results slice wire slots before filtering and deduplication',async()=>{
  const source=Array.from({length:130},(_,i)=>({album_id:i+1,album_name:'Album'+i}));
  source[63]={};source[64]=source[62];const windows=[];
  const h=host((url,req)=>{assert.equal(req.credential,undefined);const p=Number(url.searchParams.get('page'));
    assert.equal(url.searchParams.get('pagesize'),'50');windows.push(p);
    return {lists:source.slice(50*(p-1),50*p),total:130};});
  const page=await plugin.searchAlbums('x',2,61,h);
  assert.deepEqual(windows,[2,3]);assert.equal(page.items[0].id,'62');
  assert.equal(page.items.at(-1).id,'122');assert.equal(page.items.length,59);assert.equal(page.hasMore,true);
  const tail=await plugin.searchAlbums('x',3,61,h);assert.equal(tail.items.length,8);assert.equal(tail.hasMore,false);
  const bad=host(()=>({total:130,lists:source.slice(0,5)}));
  await assert.rejects(plugin.searchAlbums('x',2,61,bad),{code:'CONFLICT'});
  await assert.rejects(plugin.searchAlbums('x',1,101,h),{code:'INVALID_ARGUMENT'});
});
