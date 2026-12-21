import test from 'node:test';
import assert from 'node:assert/strict';
import { createCallnovaTurn } from '../src/callnova-dialogue.js';
import { dueReminder, eventTime, planReminder, commentGreeting } from '../src/reminders.js';
import { checkInstagram } from '../src/instagram-status.js';

const now = 1800000000000, h = 3600000;
async function ask(c, value, at = now) {
  c.reminder = null;
  const { reply } = await createCallnovaTurn(c, value, {interpret: async () => null});
  c.reminder = planReminder(c, reply, at, at);
  return reply;
}

test('a comment by itself never starts reminders, DM answer enables three', async () => {
  const c = {};
  assert.equal(planReminder(c, commentGreeting, now, now), null);
  assert.match(await ask(c, 'Reklam yönetimi'), /isminizi/);
  assert.equal(dueReminder(c, now + h - 1), null);
  for (const offset of [1,5,20]) {
    const sent = dueReminder(c, now + offset*h);
    assert.ok(sent.text);
    c.reminder = sent.next;
    assert.equal(dueReminder(c, now + offset*h + 100), null);
  }
  assert.equal(c.reminder, null);
  assert.equal(dueReminder(c, now+21*h), null);
});

test('a response renews the three attempts on the new question, even after two reminders', async () => {
  const c = {};
  await ask(c, 'Reklam yönetimi');
  for (const offset of [1,5]) c.reminder = dueReminder(c, now+offset*h).next;
  assert.equal(c.reminder.count, 2);
  assert.match(await ask(c, 'Ayşe Yıldız', now+6*h), /Instagram/);
  assert.equal(c.reminder.count, 0);
  assert.equal(c.reminder.expires, now+30*h);
  assert.equal(dueReminder(c, now+6*h+1), null);
  c.reminderSent = true;
  assert.match(await ask(c, 'Evet müsaitim', now+8*h), /Instagram/);
  assert.equal(c.callnovaLead.sector, undefined);
  assert.equal(c.reminder.count, 0);
});

test('no reminders after rejection, pause, opt out, text only, deadline or completion', async () => {
  for (const answer of ['Hayır teşekkürler','İlgilenmiyorum','Yazmayın', 'Müsait değilim']) {
    const c = {};
    await ask(c, 'Evet');
    await ask(c, answer);
    assert.equal(c.reminder, null);
  }
  const c = {};
  await ask(c, 'Evet');
  assert.deepEqual(dueReminder(c, now+24*h), {next:null});
  assert.equal(eventTime(now/1000, now), now);
  for (const value of ['Can','@test']) await ask(c, value);
  assert.equal(c.reminder.stage, 'phone');
  await ask(c, 'Telefon vermek istemiyorum');
  assert.equal(c.reminder,null);
  assert.match(await ask(c, '05321112233'), /Rüzgar Bey/);
  assert.equal(c.reminder,null);
});

test('preserve existing webhook fields and only subscribe to missing comments once', async () => {
  let fields = ['messages','messaging_postbacks'], writes = 0;
  const request = async (url, options) => {
    if (options.method === 'POST') {
      writes++;
      fields = options.body.get('subscribed_fields').split(',');
    }
    return {ok:true,json:async()=>({id:'123',username:'test',data:[{subscribed_fields:fields}]})};
  };
  for (let i=0;i<2;i++) await checkInstagram({instagramAccountId:'123',botEnabled:true,commentAutomationEnabled:true},request);
  assert.equal(writes,1);
  assert.deepEqual(fields,['messages','messaging_postbacks','comments']);
});
