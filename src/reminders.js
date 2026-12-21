import { assistantIntro, stagePrompt } from './callnova.js';

const hour = 3600000;
const delays = [hour, 5 * hour, 20 * hour];
export const commentGreeting = `Merhaba 😊 ${assistantIntro} Yorumunuz için teşekkürler! Hangi konuda bilgi almak istersiniz?`;

export function eventTime(value, now = Date.now()) {
  const n = Number(value);
  if (!n || !Number.isFinite(n)) return now;
  return Math.min(now, n < 1e12 ? n * 1000 : n);
}

export function planReminder(conversation, reply, inbound, now = Date.now()) {
  const lead = conversation.callnovaLead;
  if (!stagePrompt(lead?.stage) || lead.contactPreference === 'text' || conversation.optedOut
      || !reply?.includes('?') || inbound + 24 * hour <= now) return null;
  return { stage: lead.stage, asked: now, expires: inbound + 24 * hour, count: 0 };
}

export function dueReminder(conversation, now = Date.now()) {
  const r = conversation.reminder;
  const lead = conversation.callnovaLead;
  if (!r) return null;
  if (conversation.optedOut || lead?.contactPreference === 'text' || lead?.stage !== r.stage ||
      !stagePrompt(r.stage) || now >= r.expires - 60000 || r.count >= delays.length) return { next:null };
  if (now < r.asked + delays[r.count] || now < (r.lastSent || 0) + hour) return null;
  const question = stagePrompt(r.stage);
  const messages = [
    'Müsaitseniz kaldığımız yerden devam edelim mi? 😊',
    'Belki gözünüzden kaçmıştır diye tekrar yazayım. ' + question,
    'Sizi daha fazla meşgul etmeyeyim. Ne zaman isterseniz buradayım 😊'
  ];
  const count = r.count + 1;
  return { text: messages[r.count], next: count < delays.length ? { ...r, count, lastSent: now } : null };
}
