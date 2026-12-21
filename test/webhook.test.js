import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';

test('signed webhook: unique private comment reply, no self reply, manual takeover and DM', async t => {
  const cwd = process.cwd();
  process.chdir(await mkdtemp(join(tmpdir(),'callnova-test-')));
  t.after(() => process.chdir(cwd));
  Object.assign(process.env, { META_APP_SECRET:'demo', META_VERIFY_TOKEN:'demo', PORT:'0',
    INSTAGRAM_PAGE_ACCESS_TOKEN:'demo', INSTAGRAM_ACCOUNT_ID:'123',
    GEMINI_API_KEY:'', COMMENT_AUTOMATION_ENABLED:'true', BOT_ENABLED:'true' });
  const sent = [], request = global.fetch;
  global.fetch = async (url, options) => {
    if (url.endsWith('/messages')) sent.push(JSON.parse(options.body));
    return {ok:true,json:async()=>({id:'123',username:'test',data:[{subscribed_fields:['messages','comments']}]})};
  };
  t.after(() => { global.fetch = request; });
  const { server } = await import('../src/server.js');
  if (!server.listening) await once(server,'listening');
  t.after(() => server.close());
  const {getConversation} = await import('../src/store.js');
  const post = async (entry, bad=false) => {
    const body = JSON.stringify({object:'instagram',entry:[{id:'123', ...entry}]});
    const signature = createHmac('sha256',bad?'wrong':'demo').update(body).digest('hex');
    const r = await request('http://127.0.0.1:'+server.address().port+'/webhook',{
      method:'POST',body,headers:{'x-hub-signature-256':'sha256='+signature}
    });
    assert.equal(r.status,bad?401:200);
  };
  const comment = (id,from) => ({field:'comments',value:{id,from:{id:from},text:'🔥'}});
  const dm = id => ({sender:{id},recipient:{id:'123'},message:{mid:id,text:'Selam'}});
  await post({messaging:[dm('88')]},true);
  await post({changes:[comment('42','7'),comment('42','7'),comment('43','123')],messaging:[dm('8'),dm('8'),dm('9')]});
  await post({messaging:[{sender:{id:'123'},recipient:{id:'9'},message:{is_echo:true,text:'İnsan yanıtı'}}]});
  await wait(10500);
  assert.equal(sent.length,2);
  assert.equal(sent.find(x=>x.recipient.comment_id==='42').message.text,'Merhaba 😊 Ben CallNova’nın yapay zekâ asistanıyım. Yorumunuz için teşekkürler! Hangi konuda bilgi almak istersiniz?');
  assert.match(sent.find(x=>x.recipient.id==='8').message.text,/^Merhaba 😊 Ben CallNova’nın yapay zekâ asistanıyım\. .*soyad/);
  assert.equal((await getConversation('7')).welcomed,true);
  assert.equal((await getConversation('7')).reminder,undefined);
  assert.equal((await getConversation('8')).reminder.count,0);
  await post({messaging:[{sender:{id:'123'},recipient:{id:'8'},message:{is_echo:true,text:'Ben devraldım'}}]});
  await wait(150);
  assert.equal((await getConversation('8')).reminder,null);
});
