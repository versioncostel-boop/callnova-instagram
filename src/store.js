import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.js';

const dataDir = path.resolve('data');
const dataPrefix = `callnova-${config.callnovaDataVersion.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
const conversationsFile = path.join(dataDir, `${dataPrefix}-conversations.json`);
const leadsFile = path.join(dataDir, `${dataPrefix}-leads.json`);
const handledCommentsFile = path.join(dataDir, 'handled-comments.json');

async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')); } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

async function writeJson(file, value) {
  await mkdir(dataDir, { recursive: true });
  await writeFile(file + '.tmp', JSON.stringify(value), 'utf8');
  await rename(file + '.tmp', file);
}

// One Render instance. Serialize read-modify-write operations across users.
let writes = Promise.resolve();
function serialize(fn) {
  const next = writes.then(fn);
  writes = next.catch(() => {});
  return next;
}

export async function waitingUsers() {
  const all = await readJson(conversationsFile, {});
  return Object.keys(all).filter(id => all[id].reminder);
}

export async function getConversation(userId) {
  const all = await readJson(conversationsFile, {});
  return all[userId] || { welcomed: false, messages: [], contact: {} };
}

export async function saveConversation(userId, conversation) {
  return serialize(async () => {
    const all = await readJson(conversationsFile, {});
    all[userId] = conversation;
    await writeJson(conversationsFile, all);
  });
}

export async function queueLead(lead) {
  return serialize(async () => {
    const leads = await readJson(leadsFile, []);
    const existingIndex = leads.findIndex((item) => item.instagramUserId === lead.instagramUserId && item.phone === lead.phone);
    if (existingIndex >= 0) {
      leads[existingIndex] = { ...leads[existingIndex], ...lead, updatedAt: new Date().toISOString() };
      await writeJson(leadsFile, leads);
    } else {
      leads.push(lead);
      await writeJson(leadsFile, leads);
    }
  });
}

export async function getDailyReportData(startIso, endIso) {
  const conversations = await readJson(conversationsFile, {});
  const leads = await readJson(leadsFile, []);
  const spokenTo = Object.entries(conversations).filter(([, conversation]) => {
    const messages = conversation.messages || [];
    return messages.some((message) => message.role === 'user' && message.at >= startIso && message.at < endIso);
  });
  const dailyLeads = leads.filter((lead) => lead.createdAt >= startIso && lead.createdAt < endIso);
  const temperatureByUser = new Map(spokenTo.map(([userId, conversation]) => [userId, classifyTemperature(conversation.messages, startIso, endIso)]));
  for (const lead of dailyLeads) {
    if (['order_intent', 'payment_pending', 'receipt_reported'].includes(lead.status)) temperatureByUser.set(lead.instagramUserId, 'hot');
  }
  const hotIds = new Set([...temperatureByUser].filter(([, temperature]) => temperature === 'hot').map(([userId]) => userId));
  const coldIds = new Set([...temperatureByUser].filter(([, temperature]) => temperature === 'cold').map(([userId]) => userId));
  const purchasedIds = new Set(dailyLeads.filter((lead) => lead.status === 'receipt_reported').map((lead) => lead.instagramUserId));
  return {
    spokenTo: spokenTo.length,
    hot: hotIds.size,
    cold: coldIds.size,
    neutral: Math.max(0, spokenTo.length - hotIds.size - coldIds.size),
    purchased: purchasedIds.size,
    messages: spokenTo.reduce((total, [, conversation]) => total + (conversation.messages || []).filter((message) => message.role === 'user' && message.at >= startIso && message.at < endIso).length, 0)
  };
}

function classifyTemperature(messages, startIso, endIso) {
  const dailyTexts = (messages || [])
    .filter((message) => message.role === 'user' && message.at >= startIso && message.at < endIso)
    .map((message) => message.text.toLocaleLowerCase('tr-TR'));
  const lastText = dailyTexts.at(-1) || '';
  if (/istemiyorum|gerek yok|vazgeç|vazgec|almayacağım|almayacagim|pahalı|pahali/.test(lastText)) return 'cold';
  if (dailyTexts.some((text) => /fiyat|kaç tl|ne kadar|adet|tane|sipariş|siparis|iban|ödeme|odeme|havale|eft|kargo|indirim|ölçü|olcu|model|fotoğraf|fotograf/.test(text))) return 'hot';
  return 'neutral';
}

export async function getHandledCommentIds() {
  return new Set(await readJson(handledCommentsFile, []));
}

export async function rememberHandledCommentId(commentId) {
  return serialize(async () => {
    const ids = await readJson(handledCommentsFile, []);
    if (!ids.includes(commentId)) ids.push(commentId);
    await writeJson(handledCommentsFile, ids.slice(-5000));
  });
}
