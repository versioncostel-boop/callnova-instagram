const mobilePattern = /(?<!\d)(?:\+?90\s?)?(?:0\s?)?5\d{2}[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}(?!\d)/;

export const assistantIntro = 'Ben CallNova’nın yapay zekâ asistanıyım.';
export const contactNotice = 'Ekibimizden Rüzgar Bey sizinle iletişime geçecek.';

export const callnovaReplies = {
  askName: 'Rica etsem isminizi öğrenebilir miyim?',
  askInstagram: 'Reklam vermek istediğiniz Instagram hesabını rica edebilir miyim?',
  askPhone: 'Son olarak telefon numaranızı rica edebilir miyim?',
  completed: `Çok teşekkürler 😊 ${contactNotice}`
};

export function normalizeTurkishMobile(text) {
  const match = String(text || '').match(mobilePattern)?.[0];
  if (!match) return null;
  let digits = match.replace(/\D/g, '');
  if (digits.startsWith('90')) digits = `0${digits.slice(2)}`;
  if (digits.length === 10 && digits.startsWith('5')) digits = `0${digits}`;
  return /^05\d{9}$/.test(digits) ? digits : null;
}

export function normalizeText(text) {
  return text.toLocaleLowerCase('tr-TR').replace(/ı/g, 'i').normalize('NFD')
    .replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

export function stagePrompt(stage) {
  return {name:callnovaReplies.askName, instagram:callnovaReplies.askInstagram, phone:callnovaReplies.askPhone}[stage];
}

export function isQuestion(text) {
  const message = text.replace(/(?:https?:\/\/)?(?:www\.)?instagram\.com\/\S+|@[\w.]+/gi,'');
  return /[?？]/.test(message) || /\b(ne|neden|niye|hangi|nasil|nedir|nerede|nerden|neyi|kac|kim|kimsiniz|mi|mu|midir|mudur|misiniz|musunuz|misin|musun|anlamadim|detay|detaylar|hakkinda|bilgi|anlatin|aciklar|fiyat|fiyatlar|ucret|ucretler|kargo|e ticaret|eticaret|nasilmis|yani|nedemek|anlat|anlatir|neresi|nedenki|nicin|nasilsa|kimsin)\b/.test(normalizeText(message));
}

// Derive the next step from known values, including conversations from the old flow.
export function nextStage(lead) {
  if (!lead.name) return 'name';
  if (!lead.instagramAccount) return 'instagram';
  if (!lead.phone) return 'phone';
  return 'completed';
}

function readName(value) {
  const name = value.replace(/^(?:benim adım|benim ismim|adım|ismim|isim|ben)[: ]+/iu,'').trim();
  if (!/^[\p{L}][\p{L}’'-]{1,39}(?: +[\p{L}][\p{L}’'-]{1,39}){0,2}$/u.test(name)) return null;
  if (/\b(ben|benim|bir|hizmet|yok|var|yapiyoruz|yapiyorum|yaptim|saka|reklam|yardim|sadece|fiyatlariniz|istiyorum|olur|peki|evet|tamam|tabi|tabii|tesekkur|tesekkurler|sagol|selam|merhaba|anladim|musaitim|degilim|gerek|iletisim|sonra|lazim|vermem|olmaz|bilmem|bilmiyorum|istemem|istemiyorum|hayir)\b/.test(normalizeText(name))) return null;
  return name.split(/ +/)[0];
}

function readAccount(value, allowBare) {
  const account = value.match(/^(?:https?:\/\/)?(?:www\.)?instagram\.com\/([\w.]{1,30})\/?(?:[?#].*)?$/i)?.[1]
    || value.match(/^(?:.*\s)?@([\w.]{1,30})$/)?.[1]
    || (allowBare && /^[a-z0-9_.]{1,30}$/i.test(value) ? value : null);
  if (!account || /^\.|\.$|\.\.|^\d+$/.test(account) || /^(tamam|evet|hayir|yok|peki|selam|merhaba|tesekkurler|bilmiyorum|olur|istemem|ozel|sonra|tabii|neden|anladim|saka|sa|istemiyorum)$/i.test(account)) return null;
  return account;
}

export function advanceCallnovaLead(conversation, input = '') {
  const lead = conversation.callnovaLead ||= { stage: 'initial' };
  if (lead.stage === 'completed') return {reply:'', completedNow:false};
  const before = lead.stage;
  let value = input.trim();
  if (value && isQuestion(value)) return null;
  const phone = normalizeTurkishMobile(value);
  if (phone) value = value.replace(mobilePattern, '').replace(/[,;\s]+$/, '').trim();
  const handle = value.match(/(?:^|\s)(@[\w.]{1,30}|(?:https?:\/\/)?(?:www\.)?instagram\.com\/\S+)$/i)?.[1];
  const account = readAccount(handle || value, before === 'instagram');
  if (handle) value = value.slice(0, -handle.length).replace(/[,;\s]+$/, '').trim();
  const name = !lead.name && (before === 'name' || before === 'initial') ? readName(value) : null;
  if (input && !name && !account && !phone) return null;
  if (name) lead.name = name;
  if (account) lead.instagramAccount = account;
  if (phone) lead.phone = phone;
  lead.stage = nextStage(lead);
  if (lead.stage === 'completed') {
    lead.completedAt = new Date().toISOString();
    return {reply:callnovaReplies.completed, completedNow:true};
  }
  if (lead.contactPreference === 'text' || (input && before === lead.stage)) {
    return {reply:'Teşekkürler 😊', completedNow:false};
  }
  const prefix = name ? 'Memnun oldum 😊 ' : '';
  return {reply:prefix + stagePrompt(lead.stage), completedNow:false};
}
