import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceCallnovaLead, callnovaReplies, normalizeTurkishMobile, stagePrompt } from '../src/callnova.js';

test('yalnızca isim, hesap ve telefon yeterli', () => {
  for (const handle of ['ornek.hesap', '@ornek.hesap','https://instagram.com/ornek.hesap/']) {
    const c = {};
    assert.equal(advanceCallnovaLead(c).reply,callnovaReplies.askName);
    assert.match(advanceCallnovaLead(c,'Ece').reply,/Instagram/);
    assert.equal(advanceCallnovaLead(c,handle).reply,callnovaReplies.askPhone);
    assert.equal(advanceCallnovaLead(c,'05321112233').completedNow,true);
    assert.equal(c.callnovaLead.name,'Ece');
    assert.equal(c.callnovaLead.instagramAccount,'ornek.hesap');
    assert.equal(c.callnovaLead.phone,'05321112233');
    assert.equal(advanceCallnovaLead(c,'05321112233').completedNow,false);
    for(const key of ['sector','city','monthlyAdBudget']) assert.equal(c.callnovaLead[key],undefined);
  }
});

test('açıkça birlikte verilen bilgiler tekrar sorulmaz', () => {
  const c={};
  assert.equal(advanceCallnovaLead(c,'Ece @magaza 05321112233').completedNow,true);
  assert.equal(c.callnovaLead.name,'Ece');
  assert.equal(c.callnovaLead.instagramAccount,'magaza');
  assert.equal(normalizeTurkishMobile('+90 532 111 22 33'),'05321112233');
  assert.equal(normalizeTurkishMobile('053211122334'),null);
});

test('sorular ve geçersiz telefon kayda dönüşmez', () => {
  for(const stage of ['name','instagram','phone']) {
    const c={callnovaLead:{stage}};
    assert.match(stagePrompt(stage), /[Rr]ica/);
    for(const text of ['neden','ne bilgi vereceksiniz','Şaka yapmıştım','e ticaret hakkında','şu an uygun değilim', '12345']) {
      assert.equal(advanceCallnovaLead(c,text),null);
      assert.deepEqual(c.callnovaLead,{stage});
    }
  }
});
