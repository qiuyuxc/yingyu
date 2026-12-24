import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { MiB, telegramUploadLimit } from '../shared/types.js';
import { createApp } from '../server/app.js';
import { createAvatarService } from '../server/avatars.js';
import { providerStore, validateStorage } from '../server/storage.js';
import { fixture, ORIGIN, PNG } from './helpers.js';

const botId = '123456789';
const botToken = `${botId}:${'x'.repeat(35)}`;
const config = { botToken, chatId: '-10012345678' };

function bot(t: TestContext) {
  const messages = new Map<number, Buffer>();
  const failures = { put: false, delete: false, corrupt: false, expired: false };
  let count = 0;
  const mockFetch: typeof fetch = async (url, init) => {
    assert.equal(init?.redirect, 'error');
    const endpoint = new URL(String(url));
    assert.equal(endpoint.origin, 'https://api.telegram.org');
    const method = endpoint.pathname.split('/').at(-1)!;
    const body = init?.body as URLSearchParams;
    const ok = (result: unknown) => Response.json({ ok: true, result });
    const reject = () => Response.json({ ok: false, description: 'permission denied' }, { status: 403 });
    if (method === 'sendDocument') {
      if (failures.put) return reject();
      assert.ok(init?.body instanceof FormData);
      assert.equal(body.get('chat_id'), config.chatId);
      const document = init.body.get('document') as File;
      assert.equal(document.name, 'yingyu.bin');
      const id = ++count;
      messages.set(id, Buffer.from(await document.arrayBuffer()));
      return ok({ message_id: id, chat: { id: Number(config.chatId) }, document: { file_id: `doc-${id}` },
        date: Math.floor(Date.now() / 1000) - (failures.expired ? 49 * 3600 : 0) });
    }
    if (method === 'getFile') return ok({ file_path: `documents/${body.get('file_id')}` });
    if (method === 'deleteMessage') {
      if (failures.delete) return reject();
      assert.equal(body.get('chat_id'), config.chatId);
      if (messages.delete(Number(body.get('message_id')))) return ok(true);
      return Response.json({ ok: false, description: 'Bad Request: message to delete not found' }, { status: 400 });
    }
    const bytes = messages.get(Number(method.slice(4)));
    if (!bytes) return reject();
    const copy = new Uint8Array(bytes);
    if (failures.corrupt) copy[0] ^= 1;
    return new Response(copy);
  };
  t.mock.method(globalThis, 'fetch', mockFetch);
  return { messages, failures };
}

async function site(t: TestContext) {
  const f = await fixture(t);
  const admin = await f.user({ role: 'admin' });
  const user = await f.user();
  const fake = bot(t);
  const input = { name: 'Telegram', kind: 'telegram', config };
  const created = await f.json('/api/admin/storage', 'POST', input, admin.cookie);
  assert.equal(created.status, 201);
  const { provider } = await created.json();
  assert.equal(provider.hasSecrets, true);
  assert.deepEqual(provider.config, { chatId: config.chatId });
  const base = `/api/admin/storage/${provider.id}`;
  const row = f.db.prepare('SELECT * FROM storage_providers WHERE id=?').get(provider.id)!;
  assert.ok(!String(row.config).includes(botToken));
  assert.equal((await f.json(`${base}/activate`, 'POST', {}, admin.cookie)).status, 200);
  return { ...f, ...fake, admin, owner: user, base, row, input };
}

test('Telegram validates chat, secrets and fixed API location and limits public upload size', async t => {
  for (const bad of [{ chatId: '' }, { botToken: 'x' }, { chatId: 'not-an-id' }, { endpoint: 'https://other.example' }, { publicBaseUrl: 'https://other.example' }]) {
    assert.throws(() => validateStorage('telegram', { ...config, ...bad }));
  }
  const f = await site(t);
  f.db.prepare("UPDATE settings SET value=? WHERE key='maxUploadBytes'").run(String(80 * MiB));
  const publicSite = await (await f.request('/api/site')).json();
  assert.equal(publicSite.settings.maxUploadBytes, telegramUploadLimit);
  const testResponse = await f.json(`${f.base}/test`, 'POST', {}, f.admin.cookie);
  assert.equal(testResponse.status, 200);
  assert.equal(f.messages.size, 0);
  assert.equal(f.db.prepare('SELECT * FROM telegram_objects').get(), undefined);
  assert.equal((await f.upload(f.owner.cookie, { bytes: Buffer.concat([PNG, Buffer.alloc(telegramUploadLimit)]) })).status, 413);
  assert.equal((await f.json('/api/admin/storage/local/activate', 'POST', {}, f.admin.cookie)).status, 200);
  assert.equal((await (await f.request('/api/site')).json()).settings.maxUploadBytes, 80 * MiB);
});

test('Telegram originals survive app reload and storage switches, and deletions preserve quota on failure', async t => {
  const f = await site(t);
  const uploaded = await f.upload(f.owner.cookie, { visibility: 'private' });
  assert.equal(uploaded.status, 201);
  const { image } = await uploaded.json();
  assert.equal(image.storageId, f.row.id);
  assert.equal(f.messages.size, 1);
  assert.notDeepEqual(f.messages.get(1), PNG);
  const edit = (values: Record<string, string>) => f.json(f.base, 'PATCH', { ...f.input, config: { ...config, ...values } }, f.admin.cookie);
  assert.equal((await edit({ chatId: '123456' })).status, 409);
  assert.equal((await edit({ botToken: `${botId}1:${'y'.repeat(35)}` })).status, 409);
  assert.equal((await edit({ botToken: '' })).status, 200);
  assert.equal((await edit({ botToken: botId + ':' + 'y'.repeat(35) })).status, 200);
  await f.json('/api/admin/storage/local/activate', 'POST', {}, f.admin.cookie);
  const app = createApp(f.db, f.config);
  const request = (path: string, method = 'GET') => app.request(path, { method, headers: { Cookie: f.owner.cookie, Origin: ORIGIN } });
  assert.equal((await app.request('/i/' + image.id)).status, 401);
  const response = await request('/i/' + image.id);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), PNG);
  assert.equal(response.headers.get('Location'), null);
  f.failures.corrupt = true;
  assert.equal((await request('/i/' + image.id)).status, 502);
  f.failures.delete = true;
  const remove = () => request('/api/images/' + image.id, 'DELETE');
  assert.equal((await remove()).status, 502);
  const usage = () => f.db.prepare('SELECT used_bytes FROM users WHERE id=?').get(f.owner.id)?.used_bytes;
  assert.equal(usage(), PNG.length);
  assert.ok(f.db.prepare('SELECT * FROM telegram_objects').get());
  f.failures.delete = false;
  assert.equal((await remove()).status, 200);
  assert.equal(usage(), 0);
  assert.equal(f.messages.size, 0);
  assert.equal(f.db.prepare('SELECT * FROM telegram_objects').get(), undefined);
});

test('Telegram failed writes release reservations and older documents lose their local key on removal', async t => {
  const f = await site(t);
  f.failures.put = true;
  assert.equal((await f.upload(f.owner.cookie)).status, 502);
  assert.equal(f.db.prepare('SELECT reserved_bytes FROM users WHERE id=?').get(f.owner.id)?.reserved_bytes, 0);
  f.failures.put = false;
  f.failures.expired = true;
  const { image } = await (await f.upload(f.owner.cookie)).json();
  const key = f.db.prepare('SELECT object_key FROM images WHERE id=?').get(image.id)?.object_key as string;
  assert.equal((await f.request('/api/images/' + image.id, { method: 'DELETE', headers: { Cookie: f.owner.cookie, Origin: ORIGIN } })).status, 200);
  assert.equal(f.messages.size, 1);
  assert.equal(f.db.prepare('SELECT * FROM telegram_objects').get(), undefined);
  await assert.rejects(providerStore(f.db, f.config, f.row).get(key));
  assert.equal((await f.request('/i/' + image.id)).status, 404);
});

test('Telegram avatars are readable and a message removed in chat can still be cleaned up locally', async t => {
  const f = await site(t);
  const avatars = createAvatarService(f.db, f.config);
  const { current } = await avatars.upload(f.owner.id, PNG, 'avatar.png');
  assert.ok(current);
  const response = await f.request(current.url);
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), PNG);
  f.messages.clear();
  const cleared = await avatars.remove(f.owner.id, current.id);
  assert.equal(cleared.current, null);
  assert.equal(cleared.pendingDeletes, 0);
  assert.equal(f.db.prepare('SELECT * FROM telegram_objects').get(), undefined);
});
