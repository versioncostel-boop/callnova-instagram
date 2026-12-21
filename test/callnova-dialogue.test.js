import test from 'node:test';
import assert from 'node:assert/strict';
import { createCallnovaTurn, interpretCallnovaMessage, parseDialogue } from '../src/callnova-dialogue.js';
import { callnovaReplies } from '../src/callnova.js';

import { planReminder } from '../src/reminders.js';

const local = {interpret: async () => null};
async function ask(c, text, options = local) {
  const {reply} = await createCallnovaTurn(c, text, options);
  c.reminder = planReminder(c, reply, Date.now());
  return reply;
}

test('selamlaşma ikinci bir bilgi talebi veya hatırlatma başlatmaz', async () => {
  const c = {};
  assert.match(await ask(c,'Selam'), /yapay zekâ asistanıyım.*yardımcı/);
  assert.equal(c.reminder, null);
  assert.equal(await ask(c,'merhaba reklam yönetimi'), callnovaReplies.askName);
  assert.equal(c.reminder.stage,'name');
  assert.match(await ask(c,'Rüzgar Yenici'), /Instagram hesabını rica edebilir miyim/);
  assert.equal(c.callnovaLead.name,'Rüzgar');
  assert.equal(c.reminder.stage,'instagram');
});

test('tek isim yeterlidir, doğrudan modele gönderilmez ve aynı talep tekrarlanmaz',async () => {
  const c = {welcomed:true};
  await ask(c,'Reklam yönetimi');
  assert.doesNotMatch(await ask(c,'Bilgi almak istiyorum'), /[?]/);
  let calls = 0;
  const options = {interpret: async () => { calls++; return null; }};
  assert.match(await ask(c,'Rüzgar',options),/Instagram/);
  assert.match(await ask(c,'https://instagram.com/deneme/?igsh=abc',options),/telefon/);
  assert.match(await ask(c,'05321112233',options),/Rüzgar Bey/);
  assert.equal(calls,0);
});

test('ekran 1: itiraz, ret ve şaka alan doldurmaz ve soru eklemez', async () => {
  const c = {welcomed:true};
  await ask(c, 'Reklam yönetimi');
  await ask(c, 'Rüzgar Yenici');
  for (const [msg,expected] of [['niye soruyorsunuz',/sayfayı/],['illegal işler yapıyoruz',/veremiyoruz/],['şaka yapmıştım',/Anladım/]]) {
    const reply = await ask(c,msg);
    assert.match(reply,expected);
    assert.doesNotMatch(reply, /[?]|soyad|şehir|sektör|bütçe/i);
    assert.equal(c.reminder,null);
    assert.deepEqual(c.callnovaLead, {stage:'instagram',name:'Rüzgar'});
  }
});

test('ekran 2-3: kargo ve e-ticaret hakkında konuşmaya isim sorusu karışmaz', async () => {
  for (const stage of ['initial','name','instagram','phone']) {
    const c = {welcomed:true,callnovaLead:{stage}};
    for (const [msg,expected] of [['kargo hakkında',/kargo/],['neden',/ajans/],
      ['e ticaret hakkında bilgi istiyorum ben bu arda',/satış/],
      ['vercek misiniz bilgi e ticaret hakkında',/satın alma/],['ne bilgi vereceksiniz',/hangi ürünleri/]]) {
      const reply = await ask(c,msg);
      assert.match(reply,expected);
      assert.doesNotMatch(reply, /[?]|isminizi|numaranızı|soyad|Rüzgar/);
      assert.equal(c.reminder,null);
      assert.deepEqual(c.callnovaLead,{stage});
    }
  }
});

test('her aşamada yalnızca sorulan soruya yanıt verir ve hatırlatmayı durdurur', async () => {
  for (const stage of ['initial','name','instagram','phone','completed']) {
    const c = {callnovaLead:{stage}, reminder: {count:1}};
    const answer = 'Görsel ve video kullanabilirsiniz.';
    const reply = await ask(c, 'İçeriklerimi kendim hazırlasam olur mu', {interpret:async()=>({kind:'question',answer})});
    assert.equal(reply,answer);
    assert.deepEqual(c.callnovaLead,{stage});
    assert.equal(c.reminder,null);
    assert.match(await ask(c,'Sen bot musun'), /yapay zekâ asistanıyım\.$/);
  }
});

test('ilk mesajda bilgi almak için iletişim bilgisi vermek gerekmez', async () => {
  for (const text of ['Sizinle nasıl çalışabiliriz?', 'fiyatınız ne kadar','Ne bilgi vereceksiniz','20 bin yeter mi?','bütçe nedir']) {
    const c={};
    const reply = await ask(c,text,{interpret:async()=>{throw Error('timeout')}});
    assert.match(reply,/yapay zekâ/);
    assert.doesNotMatch(reply, /[?]|isminizi|soyad|telefon numara/);
    assert.equal(c.reminder,null);
  }
});

test('eski görüşmelerde eksik ilk alana geçer ve eski soruları sormaz', async () => {
  for (const stage of ['sector','city','budget']) {
    const c={callnovaLead:{stage,name:'Rüzgar'}};
    assert.doesNotMatch(await ask(c,'neden'), /[?]/);
    assert.equal(c.callnovaLead.stage,'instagram');
    assert.equal(await ask(c,'@callnova.tr'),callnovaReplies.askPhone);
  }
});

test('iletişim adımlarında soru sorulunca yalnızca nedeni açıklar', async () => {
  const c={welcomed:true};
  for (const [text,why] of [['Reklam yönetimi',/hitap/],['Rüzgar',/sayfayı/],['@callnova.tr',/Rüzgar Bey/]]) {
    await ask(c,text);
    const reply=await ask(c,'neden');
    assert.match(reply,why);
    assert.doesNotMatch(reply,/[?]/);
    assert.equal(c.reminder,null);
  }
  assert.equal(await ask(c,'05321112233'), 'Çok teşekkürler 😊 Ekibimizden Rüzgar Bey sizinle iletişime geçecek.');
  assert.match(await ask(c,'Ne zaman arayacaksınız?'),/net bir saat/);
  assert.equal(c.reminder,null);
});

test('telefonla arama sözü veya yeni soru modelden geçmez', () => {
  for (const answer of ['Rüzgar Bey arayacak.', 'Sizi arayacağım.', 'Sizi ararız.', 'Telefonla görüşeceğiz.', 'Adınızı paylaşın.', 'Hangi şehir?']) {
    assert.equal(parseDialogue(JSON.stringify({kind:'question',answer}), 'Ne zaman?'),null);
  }
});

test('telefon doğrudan doğrulanır ve modele gönderilmez', async () => {
  const conversation = { callnovaLead:{ stage:'phone',name:'Can',instagramAccount:'can' } };
  const result = await createCallnovaTurn(conversation, '05321112233', { interpret:async () => { assert.fail('Phone sent to model'); } });
  assert.equal(result.reply, callnovaReplies.completed);
  assert.equal(result.completedNow, true);
});

test('telefon paylaşmak istemeyen müşteriye tekrar numara dayatmaz', async () => {
  const conversation = { callnovaLead:{ stage:'phone',name:'Can',instagramAccount:'can' } };
  const result = await createCallnovaTurn(conversation, 'Telefon vermeden buradan konuşsak', {
    interpret:async () => ({kind:'question', answer:'Dilerseniz buradan da bilgi alabilirsiniz.', answerValue:null})
  });
  assert.doesNotMatch(result.reply, /telefon numaranızı/);
  assert.equal(conversation.callnovaLead.stage, 'phone');
  assert.equal(conversation.callnovaLead.contactPreference, 'text');
  const later = await createCallnovaTurn(conversation, 'Sözleşmeniz var mı?', {
    interpret:async () => ({kind:'question', answer:'Sözleşme koşulları görüşmede netleşir.', answerValue:null})
  });
  assert.doesNotMatch(later.reply, /telefon numaranızı/);
});

test('model taşıması bağlamı kullanır, telefonları gizler ve store false gönderir', async () => {
  const conversation = { callnovaLead:{ stage:'phone',name:'Can',instagramAccount:'can' }, messages:[{role:'user',text:'05321112233'}] };
  const result = await interpretCallnovaMessage(conversation, 'Neden telefon gerekiyor?', {
    settings:{geminiApiKey:'test-secret',geminiModel:'configured-model'},
    fetchImpl:async (url, request) => {
      const body = JSON.parse(request.body);
      assert.equal(body.store, false);
      assert.equal(body.model, 'configured-model');
      assert.doesNotMatch(body.input, /05321112233/);
      assert.match(body.input, /\[telefon\]/);
      return { ok:true, json:async () => ({ steps:[{type:'model_output',content:[{text:JSON.stringify({kind:'question',answer:'Görüşme için size ulaşabilmek amacıyla isteniyor.',answerValue:null})}]}] }) };
    }
  });
  assert.match(result.answer, /Görüşme/);
});

test('bozuk veya ilgisiz model cevabı kabul edilmez', () => {
  assert.equal(parseDialogue('not json', 'soru'), null);
  assert.equal(parseDialogue(JSON.stringify({kind:'question',answer:'Shopier mağazamızdan alın.'}), 'soru'), null);
  assert.equal(parseDialogue(JSON.stringify({kind:'question',answer:'Bütçeniz nedir?'}), 'soru'), null);
  assert.equal(parseDialogue(JSON.stringify({kind:'question',answer:'Detaylar görüşmede netleşir.',answerValue:'uydurulan değer'}), 'soru').answerValue, null);
});
