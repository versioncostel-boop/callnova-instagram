import { config } from './config.js';

// Keep tokens, user IDs and error payloads out of logs.
export async function checkInstagram(settings = config, request = fetch) {
  if (!settings.instagramAccountId) return;
  const root = 'https://graph.instagram.com/' + settings.instagramApiVersion + '/';
  const headers = { authorization: 'Bearer ' + settings.instagramAccessToken };
  const read = async (path, options = {}) => {
    const response = await request(root + path, { headers, signal: AbortSignal.timeout(10000), ...options });
    const body = await response.json();
    if (!response.ok) throw new Error('HTTP ' + response.status + ' Meta ' + body.error?.code + '/' + body.error?.error_subcode);
    return body;
  };
  const id = settings.instagramAccountId;
  const account = await read('me?fields=id,user_id,username');
  if (![account.id, account.user_id].some(value => String(value) === id)) throw new Error('IG account mismatch');
  console.log('IG account verified @' + account.username + ' bot=' + settings.botEnabled + ' comments=' + settings.commentAutomationEnabled);
  for (const [label, path] of [['inbox', id + '/conversations?platform=instagram&fields=id&limit=1'], ['comments', id + '/media?fields=comments.limit(1){id}&limit=1']]) {
    try {
      await read(path);
      console.log('IG ' + label + ' read OK');
    } catch (error) { console.warn('IG ' + label + ': ' + error.message); }
  }
  const subscription = id + '/subscribed_apps';
  const result = await read(subscription);
  const fields = result.data?.[0]?.subscribed_fields;
  if (!Array.isArray(fields) || result.data.length !== 1) {
    console.warn('IG verify app subscription manually: count=' + result.data?.length);
    return;
  }
  console.log('IG subscriptions: ' + fields.join(','));
  if (settings.botEnabled && settings.commentAutomationEnabled && fields.includes('messages') && !fields.includes('comments')) {
    await read(subscription, { method: 'POST', body: new URLSearchParams({subscribed_fields: [...fields, 'comments'].join(',')}) });
    const updated = await read(subscription);
    console.log('IG updated subscriptions: ' + updated.data[0].subscribed_fields.join(','));
  }
}
