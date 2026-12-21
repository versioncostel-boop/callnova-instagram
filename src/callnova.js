const mobilePattern = /(?<!\d)(?:\+?90\s?)?(?:0\s?)?5\d{2}[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}(?!\d)/;

export const assistantIntro = 'Ben CallNova’nın yapay zekâ asistanıyım.';
export const contactNotice = 'Ekibimizden Rüzgar Bey sizinle iletişime geçecek.';

export const callnovaReplies = {
  askName: 'Adınızı ve soyadınızı öğrenebilir miyim?',
  askSector: 'İşletmeniz hangi sektörde?',
  askCity: 'Peki, işletmeniz hangi şehirde?',
  askInstagram: 'Bir de reklam vermek istediğiniz Instagram hesabını paylaşır mısınız?',
  askBudget: 'Reklama ayda yaklaşık ne kadar ayırmayı düşünüyorsunuz?',
  askPhone: 'Son olarak, sizinle iletişime geçebilmemiz için telefon numaranızı paylaşır mısınız?',
  askValidPhone: 'Numarayı tam okuyamadım. Cep telefonunuzu 05 ile başlayacak şekilde tekrar yazar mısınız?',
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

export function advanceCallnovaLead(conversation, text) {
  const value = String(text || '').trim();
  const lead = conversation.callnovaLead ||= { stage: 'initial' };

  if (lead.stage === 'completed') return { reply: callnovaFollowUp(value), completedNow: false };
  if (lead.stage === 'initial') {
    if (!lead.name) {
      lead.stage = 'name';
      return { reply: callnovaReplies.askName, completedNow: false };
    }
    lead.stage = 'sector';
    return { reply: callnovaReplies.askSector, completedNow: false };
  }
  const clarification = intakeClarification(lead.stage, value);
  if (clarification) return { reply: clarification, completedNow: false };
  if (/^(tamam|ok|peki|evet|hayır|hayir|merhaba|selam|sağol|sagol|teşekkürler|tesekkurler)[.!\s]*$/iu.test(value)) {
    return { reply: stagePrompt(lead.stage), completedNow: false };
  }
  if (/^(?:evet |şimdi |su an |şu an )?(?:m[uü]saitim|uygunum|buyurunuz|buyurun|devam|olur|tabii|peki|tamam|buraday[iı]m)[.! ]*$/iu.test(value)
      || (lead.stage !== 'phone' && normalizeTurkishMobile(value))) {
    return { reply: stagePrompt(lead.stage), completedNow: false };
  }
  if (lead.stage === 'name') {
    const full = value.replace(/^(?:benim adım|adım|ben|ad soyad)[: ]+/iu, '').replace(/\s+/g, ' ').trim();
    if (!/^[\p{L}][\p{L}’'-]+(?: [\p{L}][\p{L}’'-]+){1,5}$/u.test(full) || full.length > 100 ||
        /\b(bilgi|istiyorum|vermek|reklam|yonetimi|merhaba|selam|evet|musait|degilim|fiyat|tesekkur|ucret|almak|hayir|olur|tamam|lazim)\b/.test(normalized(full))) {
      return { reply: callnovaReplies.askName, completedNow: false };
    }
    lead.name = full;
    lead.stage = 'sector';
    return { reply: `Memnun oldum! ${callnovaReplies.askSector}`, completedNow: false };
  }
  if (lead.stage === 'sector') {
    lead.sector = value;
    lead.stage = 'city';
    return { reply: callnovaReplies.askCity, completedNow: false };
  }
  if (lead.stage === 'city') {
    lead.city = value;
    lead.stage = 'instagram';
    return { reply: callnovaReplies.askInstagram, completedNow: false };
  }
  if (lead.stage === 'instagram') {
    const account = value.match(/(?:https?:\/\/)?(?:www\.)?instagram\.com\/([a-zA-Z0-9_.]{1,30})(?:[/?#]|$)/)?.[1]
      || value.match(/(?:^|\s)@([a-zA-Z0-9_.]{1,30})(?=\s|$)/)?.[1]
      || (/^[a-zA-Z0-9_.]{1,30}$/.test(value) ? value : null);
    if (!account) return { reply: 'Hesabı bulabilmem için kullanıcı adını @hesapadi gibi yazar mısınız?', completedNow: false };
    lead.instagramAccount = account;
    lead.stage = 'budget';
    return { reply: callnovaReplies.askBudget, completedNow: false };
  }
  if (lead.stage === 'budget') {
    if (!isBudgetAnswer(value)) return { reply: 'Net bir rakam şart değil 😊 Ayda yaklaşık ne kadar düşünüyorsunuz? Henüz belli değilse “belirlemedim” yazabilirsiniz.', completedNow: false };
    lead.monthlyAdBudget = value;
    lead.stage = 'phone';
    return { reply: callnovaReplies.askPhone, completedNow: false };
  }

  const phone = normalizeTurkishMobile(value);
  if (!phone) return { reply: callnovaReplies.askValidPhone, completedNow: false };
  lead.phone = phone;
  lead.stage = 'completed';
  lead.completedAt = new Date().toISOString();
  return { reply: callnovaReplies.completed, completedNow: true };
}

function normalized(text) {
  return text.toLocaleLowerCase('tr-TR').replace(/[çğıöşü]/g, char => ({ ç:'c', ğ:'g', ı:'i', ö:'o', ş:'s', ü:'u' })[char]);
}

export function stagePrompt(stage) {
  return ({ name:callnovaReplies.askName, sector:callnovaReplies.askSector, city:callnovaReplies.askCity,
    instagram:callnovaReplies.askInstagram, budget:callnovaReplies.askBudget, phone:callnovaReplies.askPhone })[stage];
}

export function isQuestion(text) {
  const value = normalized(text);
  return /\?|\b(nasil|neden|niye|nedir|neydi|neyi|nere|hangi|kac|ne zaman|ne kadar|ne demek|ne icin|ne ise|anlamadim|anlayamadim|aciklar|anlatir|yani nasil)\b/.test(value)
    || /\b(mi|mu|midir|mudur|misiniz|musunuz|miyiz|muyuz)\b/.test(value);
}

export function isBudgetAnswer(text) {
  if (isQuestion(text) || normalizeTurkishMobile(text)) return false;
  const value = normalized(text).trim();
  if (/^(henuz\s+)?(belirlemedim|belirlemedik|belli degil|karar vermedim|bilmiyorum|butcem yok|butce yok|sifir)([.!\s]*)$/.test(value)) return true;
  if (/^\d+(?:[.,]\d+)*(?:\s*[-–]\s*\d+(?:[.,]\d+)*)?$/.test(value)) return value.replace(/\D/g, '').length <= 9;
  return /\b\d+(?:[.,]\d+)*\s*(bin|milyon|k|tl|lira|₺|dolar|euro|usd|eur)\b/.test(value)
    || /\b(on|yirmi|otuz|kirk|elli|altmis|yetmis|seksen|doksan|yuz|iki yuz|uc yuz)\s+(bin|milyon)\b/.test(value);
}

function intakeClarification(stage, text) {
  if (!isQuestion(text)) return '';
  const value = normalized(text);
  if (stage === 'budget' && /aylik|gunluk|butce|nasil|anlama|ne demek|neyi|ne kadar|mi\b/.test(value)) {
    return 'Reklamlar için bir ayda ne kadar ayırmayı düşünüyorsunuz? Yaklaşık bir rakam da olur.';
  }
  if (/bot|yapay zek|robot/.test(value)) return `${assistantIntro} ${stagePrompt(stage)}`;
  if (/fiyat|ucret|paket/.test(value)) return `Ücreti, ihtiyacınıza göre Rüzgar Bey’le birlikte netleştirebilirsiniz. ${stagePrompt(stage)}`;
  if (/ne zaman|kacta|ulas|donus/.test(value)) return `${contactNotice} Şimdiden net bir saat söyleyemiyorum. ${stagePrompt(stage)}`;
  if (/nasil calis|nasil hizmet|ne yapi|ne hizmet|calisma sekli/.test(value)) return `Önce işletmenizi biraz tanıyalım, sonra Rüzgar Bey’le reklamları konuşabilirsiniz. ${stagePrompt(stage)}`;
  const explanations = {
    name: 'Sizi tanımak için soruyorum 😊 Adınızı ve soyadınızı yazar mısınız?',
    sector: 'Mesela giyim ya da yeme içme gibi. Siz ne iş yapıyorsunuz?',
    city: 'İşletmenizin nerede olduğunu merak ettim. Hangi şehirdesiniz?',
    instagram: 'Reklam vermek istediğiniz sayfayı kastettim. Kullanıcı adını @ ile yazar mısınız?',
    budget: 'Reklam için ayda ne kadar ayırmayı düşünüyorsunuz? Yaklaşık bir rakam yeterli.',
    phone: 'Ekibimizden Rüzgar Bey sizinle iletişime geçebilsin diye sordum. Hangi numaradan ulaşabiliriz?'
  };
  if (/nasil|neden|niye|nedir|neyi|anlamadim|anlayamadim|aciklar|anlatir|hangi|ne demek|ne icin/.test(value)) return explanations[stage];
  return `Bunu Rüzgar Bey’le görüşürken netleştirebilirsiniz. ${stagePrompt(stage)}`;
}

export function callnovaFollowUp(text) {
  const value = text.toLocaleLowerCase('tr-TR');
  if (/ne zaman|kaçta|kacta|ne kadar sür|bugün|bugun|yarın|yarin|ulaş|ulas|ara(?:r|yacak|ma)|dönüş|donus/.test(value)) {
    return `${contactNotice} Şimdiden net bir saat söyleyemiyorum.`;
  }
  if (/fiyat|ücret|ucret|paket|ne kadar|kaç tl|kac tl/.test(value)) {
    return 'Ücreti ve neler yapabileceğimizi Rüzgar Bey’le konuşabilirsiniz.';
  }
  if (/bot|yapay zek|robot/.test(value)) {
    return `${assistantIntro} 😊 ${contactNotice}`;
  }
  if (/teşekkür|tesekkur|sağ\s*ol|sag\s*ol|kolay gelsin/.test(value) && !/[?]|nasıl|nasil|neden|hangi/.test(value)) {
    return 'Rica ederim, iyi günler dilerim 😊';
  }
  return 'Bunu Rüzgar Bey’le de konuşabilirsiniz. Aklınıza başka bir şey gelirse buradayım 😊';
}
