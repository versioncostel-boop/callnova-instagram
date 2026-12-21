import { checkInstagram } from './instagram-status.js';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { config, assertRuntimeConfig } from './config.js';
import { normalizeInstagramEvent } from './instagram-event.js';
import { createCallnovaTurn } from './callnova-dialogue.js';
import { saveLead } from './crm.js';
import { sendDailyReport } from './email.js';
import { getInstagramProfile, sendInstagramCommentPrivateReply, sendInstagramCommentReply, sendInstagramMessage } from './instagram.js';
import { waitingUsers, getConversation, getDailyReportData, getHandledCommentIds, rememberHandledCommentId, saveConversation } from './store.js';

import { commentGreeting, eventTime, dueReminder, planReminder } from './reminders.js';

const pendingMessages = new Map();
const messageHandlers = new Map();
const recentBotMessages = new Map();
const handledMessageIds = new Set();
const recentInboundFingerprints = new Map();
const handledCommentIds = new Set();
const commentReplyTimestamps = [];
const batchDelayMs = 10_000;
const publicCommentReply = "DM'den dönüş yapılmıştır.";
const commentReplyDelayMs = 10_000;
const maxCommentRepliesPerHour = 30;
const commentReplyWindowMs = 60 * 60 * 1000;
const duplicateMessageWindowMs = 2_000;
const botEchoWindowMs = 2 * 60 * 1000;

function sendHtml(response, title, content) {
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  response.end(`<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} | CallNova</title><style>body{font-family:Arial,sans-serif;line-height:1.6;max-width:760px;margin:48px auto;padding:0 20px;color:#17202a}h1{font-size:28px}h2{margin-top:28px;font-size:20px}a{color:#7a5a27}</style></head><body><h1>${title}</h1>${content}</body></html>`);
}

function verifySignature(rawBody, signature) {
  if (!signature || !config.metaAppSecret) return false;
  const expected = `sha256=${createHmac('sha256', config.metaAppSecret).update(rawBody).digest('hex')}`;
  return signature.length === expected.length && timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

async function sendBotMessage(recipientId, text) {
  recentBotMessages.set(recipientId, { text, at: Date.now() });
  await sendInstagramMessage(recipientId, text);
}

function forUser(id, task) {
  const previous = messageHandlers.get(id) || Promise.resolve();
  const current = previous.catch(() => {}).then(task);
  messageHandlers.set(id, current);
  return current.finally(() => {
    if (messageHandlers.get(id) === current) messageHandlers.delete(id);
  });
}

function cancelReminder(id) {
  return forUser(id, async () => {
    const c = await getConversation(id);
    if (c.reminder) {
      c.reminder = null;
      await saveConversation(id, c);
    }
  }).catch(console.error);
}

let checking = false;
async function checkReminders() {
  if (checking || !config.botEnabled) return;
  checking = true;
  try {
    for (const id of await waitingUsers()) {
      if (pendingMessages.has(id) || messageHandlers.has(id)) continue;
      await forUser(id, async () => {
        const c = await getConversation(id);
        const due = dueReminder(c);
        if (!due || pendingMessages.has(id)) return;
        // Claim before sending to avoid duplicate delivery on an ambiguous network error.
        c.reminder = due.next;
        c.reminderSent = Boolean(due.text);
        await saveConversation(id, c);
        if (!due.text || pendingMessages.has(id)) return;
        try {
          await sendBotMessage(id, due.text);
          console.log('DM hatırlatması gönderildi.');
        } catch (error) {
          c.reminder = null;
          await saveConversation(id, c);
          throw error;
        }
      }).catch(console.error);
    }
  } finally { checking = false; }
}

async function handleMessage(senderId, pending) {
  const text = pending.texts.join('\n');
  const inbound = pending.inbound;
  if (pending.cancelled || Date.now() >= inbound + 86400000) return;
  const conversation = await getConversation(senderId);
  conversation.messages = [...conversation.messages, { role: 'user', text, at: new Date().toISOString() }].slice(-8);
  const { reply } = await createCallnovaTurn(conversation, text);

  if (pending.cancelled) return;
  if (conversation.callnovaLead?.stage === 'completed' && !conversation.callnovaLead.crmDelivered && !conversation.optedOut) {
    const profile = await getInstagramProfile(senderId).catch(() => ({}));
    const destination = await saveLead({
      instagramUserId: senderId,
      instagramUsername: profile.username || '',
      name: conversation.callnovaLead.name || '',
      phone: conversation.callnovaLead.phone,
      instagramAccount: conversation.callnovaLead.instagramAccount,
      source: 'callnova_instagram_dm',
      requested: 'advertising_consultation',
      status: 'callnova_lead_ready',
      retry: Boolean(conversation.callnovaLead.saved),
      issue: `Reklam hesabı: @${conversation.callnovaLead.instagramAccount}`,
      createdAt: new Date().toISOString()
    });
    conversation.callnovaLead.saved = true;
    conversation.callnovaLead.crmDelivered = destination === 'crm';
  }

  conversation.reminder = null;
  await saveConversation(senderId, conversation);
  if (!reply || pending.cancelled || Date.now() >= inbound + 86400000) return;
  await sendBotMessage(senderId, reply);
  conversation.welcomed = true;
  conversation.messages = [...conversation.messages, { role: 'assistant', text: reply, at: new Date().toISOString() }].slice(-8);
  conversation.reminder = planReminder(conversation, reply, inbound);
  await saveConversation(senderId, conversation);
  console.log(`DM yanıtlandı: ${senderId}`);
}

const inFlight = new Map();
async function queueIncomingMessage(senderId, text, inbound) {
  if (!senderId || !text?.trim()) return;
  console.log(`DM alındı: ${senderId}`);

  const pending = pendingMessages.get(senderId) || { texts: [], timer: null };
  pending.inbound = inbound;
  pending.texts.push(text);
  clearTimeout(pending.timer);
  pending.timer = setTimeout(() => {
    pendingMessages.delete(senderId);
    forUser(senderId, async () => {
      inFlight.set(senderId, pending);
      try { await handleMessage(senderId, pending); }
      finally { inFlight.delete(senderId); }
    }).catch(console.error);
  }, batchDelayMs);
  pendingMessages.set(senderId, pending);
}

function customerIdForEcho(event) {
  return event.recipient?.id || event.value?.recipient?.id || event.recipient_id || event.value?.recipient_id;
}

function handleOutgoingEcho(event, messageText) {
  const customerId = customerIdForEcho(event);
  if (!customerId) return;
  const recentBotMessage = recentBotMessages.get(customerId);
  const isOwnBotEcho = recentBotMessage
    && recentBotMessage.text === messageText
    && Date.now() - recentBotMessage.at <= botEchoWindowMs;
  if (isOwnBotEcho) {
    console.log('Botun kendi mesaj eventi yok sayıldı.');
    return;
  }

  if (inFlight.has(customerId)) inFlight.get(customerId).cancelled = true;
  cancelReminder(customerId);
  const pending = pendingMessages.get(customerId);
  if (pending) {
    clearTimeout(pending.timer);
    pendingMessages.delete(customerId);
    console.log(`İnsan yanıt verdi: bekleyen bot yanıtı iptal edildi (${customerId}).`);
  }
}

function acceptIncomingMessage(event) {
  if (!config.botEnabled) {
    console.log('Bot pasif: gelen DM yanıtlanmadı.');
    return;
  }
  const { senderId, messageId, isEcho, text } = normalizeInstagramEvent(event);
  if (!senderId) return;
  if (isEcho || senderId === config.instagramAccountId) {
    if (text === commentGreeting) return;
    handleOutgoingEcho(event, text);
    return;
  }
  if (!text) {
    if (event.message?.attachments || event.value?.message?.attachments) cancelReminder(senderId);
    return;
  }
  if (messageId && handledMessageIds.has(messageId)) return;
  if (messageId) {
    handledMessageIds.add(messageId);
    if (handledMessageIds.size > 5000) handledMessageIds.clear();
  }
  const now = Date.now();
  const fingerprint = `${senderId}:${text.toLocaleLowerCase('tr-TR')}`;
  const previousAt = recentInboundFingerprints.get(fingerprint);
  if (!messageId && previousAt && now - previousAt < duplicateMessageWindowMs) {
    console.log(`Tekrarlanan müşteri mesajı yok sayıldı: ${senderId}`);
    return;
  }
  recentInboundFingerprints.set(fingerprint, now);
  for (const [key, timestamp] of recentInboundFingerprints) {
    if (now - timestamp > duplicateMessageWindowMs) recentInboundFingerprints.delete(key);
  }
  const inbound = eventTime(event.timestamp ?? event.value?.timestamp);
  if (now >= inbound + 86400000) return;
  cancelReminder(senderId);
  queueIncomingMessage(senderId, text, inbound).catch(console.error);
}

async function queueCommentReplies({id: commentId, from, text}) {
  const commenterId = from?.id;
  // A reply webhook can omit the sender. Never respond to our own acknowledgment.
  if (text?.trim() === publicCommentReply) return;
  if (!config.commentAutomationEnabled || !config.botEnabled || !commentId ||
      commenterId === config.instagramAccountId || handledCommentIds.has(commentId)) return;
  handledCommentIds.add(commentId);
  const sendWhenAllowed = async () => {
    if (commenterId && (await getConversation(commenterId)).optedOut) return;
    const now = Date.now();
    while (commentReplyTimestamps[0] <= now - commentReplyWindowMs) commentReplyTimestamps.shift();

    if (commentReplyTimestamps.length >= maxCommentRepliesPerHour) {
      const nextAllowedAt = commentReplyTimestamps[0] + commentReplyWindowMs + 100;
      setTimeout(run, Math.max(100, nextAllowedAt - now));
      return;
    }

    commentReplyTimestamps.push(now);
    await sendInstagramCommentPrivateReply(commentId, commentGreeting);
    await rememberHandledCommentId(commentId);
    if (commenterId) {
      await forUser(commenterId, async () => {
        const conversation = await getConversation(commenterId);
        if (conversation.welcomed) return;
        conversation.welcomed = true;
        await saveConversation(commenterId, conversation);
      });
    }
    console.log('Yorum özel mesajı gönderildi.');
    // Keep the DM marked as handled even if Instagram rejects the public reply.
    await sendInstagramCommentReply(commentId, publicCommentReply);
    console.log('DM bildirimi ilgili yoruma yanıt olarak gönderildi.');
  };
  const run = () => sendWhenAllowed().catch(console.error);
  setTimeout(run, commentReplyDelayMs);
}

export const server = createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host}`);
  if (request.method === 'GET' && url.pathname === '/privacy-policy') {
    return sendHtml(response, 'Gizlilik Politikası', `<p>Son güncelleme: 21 Aralık 2026</p><p>CallNova, Instagram üzerinden reklam hizmeti hakkında bilgi isteyen işletmelerin talebini yönetmek için otomatik yanıt sistemi kullanır.</p><h2>İşlediğimiz bilgiler</h2><p>Instagram kullanıcı kimliği, gönderilen mesajlar, isim, Instagram hesabı ve gönüllü olarak paylaşılan telefon numarası işlenebilir.</p><h2>Kullanım amacı</h2><p>Bilgiler, reklam hizmeti talebini kaydetmek ve yetkili ekibin geri dönüş sağlaması ve cevap bekleyen görüşmeleri hatırlatmak amacıyla kullanılır.</p><h2>Paylaşım ve saklama</h2><p>İletişim bilgileri, müşteri takibi amacıyla yetkili ekip ve kullanılan CRM sistemiyle paylaşılabilir.</p><h2>Haklar ve iletişim</h2><p>Bilgi talebi, düzeltme veya silme isteği için CallNova ile Instagram üzerinden iletişime geçebilirsiniz.</p><p><a href="/data-deletion">Veri silme talimatları</a> · <a href="/terms">Kullanım koşulları</a></p>`);
  }
  if (request.method === 'GET' && url.pathname === '/data-deletion') {
    return sendHtml(response, 'Veri Silme Talimatları', `<p>CallNova ile paylaştığınız kişisel verilerin silinmesini istemek için Instagram üzerinden “Veri Silme Talebi” başlıklı mesaj gönderin.</p><p>Mesajda Instagram kullanıcı adınızı ve silinmesini istediğiniz iletişim bilgisini belirtin. Kimlik doğrulamasından sonra talep en geç 30 gün içinde sonuçlandırılır.</p>`);
  }
  if (request.method === 'GET' && url.pathname === '/terms') {
    return sendHtml(response, 'Kullanım Koşulları', `<p>CallNova Instagram yanıt sistemi reklam hizmeti talebini toplar ve ekibin geri dönüş sürecini başlatır. Otomatik yanıtlar bilgi amaçlıdır; nihai hizmet kapsamı ekip tarafından teyit edilir.</p><p>Hizmeti kullanarak Instagram ve Meta kurallarına uygun davranmayı kabul edersiniz.</p><p>İletişim: CallNova Instagram hesabı.</p>`);
  }
  if (request.method === 'GET' && url.pathname === '/health') {
    response.writeHead(200, { 'content-type': 'application/json' });
    return response.end(JSON.stringify({ ok: true }));
  }
  if (request.method === 'GET' && url.pathname === '/webhook') {
    if (url.searchParams.get('hub.mode') === 'subscribe' && url.searchParams.get('hub.verify_token') === config.metaVerifyToken) {
      response.writeHead(200, { 'content-type': 'text/plain' });
      return response.end(url.searchParams.get('hub.challenge'));
    }
    response.writeHead(403); return response.end();
  }
  if (request.method === 'POST' && url.pathname === '/webhook') {
    const raw = await readBody(request);
    if (!verifySignature(raw, request.headers['x-hub-signature-256'])) {
      console.error('Webhook imzası reddedildi. META_APP_SECRET kontrol edilmeli.');
      response.writeHead(401); return response.end();
    }
    response.writeHead(200); response.end('EVENT_RECEIVED');
    const payload = JSON.parse(raw.toString('utf8'));
    const eventSummary = (payload.entry || []).flatMap((entry) => [
      ...(entry.messaging || []).map(() => 'messaging'),
      ...(entry.changes || []).map((change) => change.field || 'change')
    ]);
    console.log(`Webhook doğrulandı: ${eventSummary.join(', ') || 'boş event'}`);
    for (const entry of payload.entry || []) {
      for (const event of entry.messaging || []) {
        acceptIncomingMessage(event);
      }
      for (const change of entry.changes || []) {
        if (change.field === 'comments' && change.value?.id) {
          queueCommentReplies(change.value).catch(console.error);
        }
        if (['messages', 'messaging_postbacks'].includes(change.field)) acceptIncomingMessage(change);
      }
    }
    return;
  }
  response.writeHead(404); response.end();
});

function scheduleDailyReport() {
  const now = new Date();
  const next = new Date(now);
  next.setHours(24, 0, 0, 0);
  const reportTimer = setTimeout(async function runReport() {
    const end = new Date();
    const start = new Date(end);
    start.setDate(start.getDate() - 1);
    try {
      const report = await getDailyReportData(start.toISOString(), end.toISOString());
      await sendDailyReport(report, start.toISOString().slice(0, 10));
      console.log('Günlük rapor e-postası gönderildi.');
    } catch (error) {
      console.error('Günlük rapor gönderilemedi:', error);
    }
    scheduleDailyReport();
  }, Math.max(1000, next.getTime() - now.getTime()));
  reportTimer.unref();
}

assertRuntimeConfig();
server.listen(config.port, () => {
  console.log(`CallNova bot port ${config.port} üzerinde çalışıyor.`);
  console.log(config.geminiApiKey ? 'CallNova bağlamlı soru yanıtı aktif.' : 'CallNova soru yanıtı yedek kurallarla çalışıyor: GEMINI_API_KEY eksik.');
  console.log(config.crmWebhookUrl ? 'CRM anlık aktarımı aktif.' : 'CRM yerel kuyruğu aktif.');
  scheduleDailyReport();
  const reminders = setInterval(() => checkReminders().catch(console.error), 60000);
  server.once('close', () => clearInterval(reminders));
  checkInstagram().catch(error => console.error('IG connection check:', error.message));
  getHandledCommentIds()
    .then((ids) => ids.forEach((id) => handledCommentIds.add(id)))
    .catch((error) => console.error('Yorum geçmişi okunamadı:', error));
});
