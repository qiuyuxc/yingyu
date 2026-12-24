import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import type { ProtectionSettings } from '../shared/types.js';
import { createApp } from '../server/app.js';
import { fixture, TEST_PASSWORD, type Fixture } from './helpers.js';

const path = '/api/admin/protection';
const read = async (f: Fixture, cookie: string): Promise<ProtectionSettings> =>
  (await f.request(path, { headers: { Cookie: cookie } })).json();
const cap = { enabled: true, provider: 'cap', siteKey: 'site-1', endpoint: 'https://cap.example.test/base/',
  secret: 'private-cap-test-key', actions: ['login', 'register', 'feedback'] };

test('verification is opt-in and admin secrets stay encrypted and bound to their destination', async t => {
  const f = await fixture(t);
  const admin = await f.user({ role: 'admin' });
  const user = await f.user();
  const initial = await read(f, admin.cookie);
  assert.equal(initial.captcha.enabled, false);
  const change = (captcha: object, cookie = admin.cookie) => f.json(path, 'PATCH', { limits: initial.limits, captcha }, cookie);
  assert.equal((await change(cap, user.cookie)).status, 403);
  assert.equal((await change({ ...cap, secret: '' })).status, 400);
  assert.equal((await change({ ...cap, actions: [] })).status, 400);
  assert.equal((await change({ ...cap, endpoint: 'http://cap.example.test' })).status, 400);
  assert.equal((await change({ ...cap, enabled: false })).status, 200);
  const saved = await read(f, admin.cookie);
  assert.equal(saved.captcha.hasSecret, true);
  assert.equal(saved.captcha.endpoint, 'https://cap.example.test/base');
  assert.equal((await (await f.request('/api/site')).json()).captcha, undefined);
  assert.equal((await change({ ...saved.captcha, enabled: true, endpoint: 'https://other.example.test' })).status, 400);
  assert.equal((await change({ ...saved.captcha, enabled: true })).status, 200);
  const restored = createApp(f.db, f.config);
  for (const url of ['/api/site', '/api/mobile/v1/capabilities', path]) {
    const data = await (await restored.request(url, { headers: { Cookie: admin.cookie } })).json();
    assert.equal(data.captcha.siteKey, cap.siteKey);
    assert.equal(data.captcha.secret, undefined);
    if (url !== path) assert.equal(data.limits, undefined);
  }
  assert.ok(!String(f.db.prepare('SELECT config FROM protection_config').get()?.config).includes(cap.secret));
  assert.ok(!JSON.stringify(f.db.prepare('SELECT * FROM audit').all()).includes(cap.secret));
});

test('Cap protects both login routes, registration and feedback with action checks and single-use proofs', async t => {
  const f = await fixture(t);
  const admin = await f.user({ role: 'admin' });
  const initial = await read(f, admin.cookie);
  await f.json(path, 'PATCH', { ...initial, captcha: cap }, admin.cookie);
  const calls: Record<string, string>[] = [];
  const mockFetch: typeof fetch = async (url, init) => {
    assert.equal(String(url), 'https://cap.example.test/base/site-1/siteverify');
    assert.equal(init?.redirect, 'error');
    const data = JSON.parse(String(init?.body));
    calls.push(data);
    if (data.response === 'offline') throw new Error('unavailable');
    return Response.json({ success: data.response !== 'invalid', action: data.response === 'mismatch' ? 'other' : data.action });
  };
  t.mock.method(globalThis, 'fetch', mockFetch);
  const credentials = { email: admin.email, password: TEST_PASSWORD };
  const login = (captcha?: string) => f.json('/api/auth/login', 'POST', { ...credentials, captcha });
  const signup = { email: 'new@example.test', name: 'New', password: TEST_PASSWORD };
  for (const base of ['/api/auth/', '/api/mobile/v1/auth/']) {
    assert.equal((await f.json(base + 'login', 'POST', credentials)).status, 403);
    assert.equal((await f.json(base + 'register', 'POST', signup)).status, 403);
  }
  assert.equal((await f.json('/api/feedback/guest', 'POST', { title: '问题', content: '描述' })).status, 403);
  assert.equal(calls.length, 0);
  assert.equal((await login('invalid')).status, 403);
  assert.equal((await login('mismatch')).status, 403);
  assert.equal((await login('offline')).status, 503);
  const attempts = await Promise.all([login('once'), login('once')]);
  assert.deepEqual(attempts.map(r => r.status).sort(), [200, 403]);
  assert.deepEqual(calls[0], { response: 'invalid', secret: cap.secret, action: 'login' });
  assert.equal((await f.json('/api/mobile/v1/auth/login', 'POST', { ...credentials, captcha: 'mobile' })).status, 200);
  assert.equal((await f.json('/api/auth/register', 'POST', { ...signup, captcha: 'signup' })).status, 201);
  assert.equal(calls.at(-1)?.action, 'register');
  assert.equal((await f.json('/api/feedback/guest', 'POST', { title: '问题', content: '描述', captcha: 'feedback' })).status, 201);
  assert.equal(calls.at(-1)?.action, 'feedback');
});

test('GeeTest verifies the configured captcha ID and signs the lot with the private key, including disabled admin tests', async t => {
  const f = await fixture(t);
  const admin = await f.user({ role: 'admin' });
  const initial = await read(f, admin.cookie);
  const settings = { ...initial, captcha: { ...cap, provider: 'geetest', enabled: false, endpoint: '', actions: ['login'] } };
  assert.equal((await f.json(path, 'PATCH', settings, admin.cookie)).status, 200);
  const mockFetch: typeof fetch = async (url, init) => {
    assert.equal(String(url), 'https://gcaptcha4.geetest.com/validate?captcha_id=site-1');
    const params = init?.body as URLSearchParams;
    const lot = params.get('lot_number')!;
    assert.equal(params.get('sign_token'), createHmac('sha256', cap.secret).update(lot).digest('hex'));
    assert.equal(params.get('pass_token'), 'pass');
    return Response.json({ result: lot === 'invalid' ? 'fail' : 'success', captcha_args: { lot_number: lot } });
  };
  t.mock.method(globalThis, 'fetch', mockFetch);
  const proof = { lot_number: 'test', gen_time: '123456', pass_token: 'pass', captcha_output: 'out' };
  assert.equal((await f.json(path + '/test', 'POST', { captcha: proof }, admin.cookie)).status, 200);
  settings.captcha.enabled = true;
  await f.json(path, 'PATCH', settings, admin.cookie);
  const login = (lot: string) => f.json('/api/auth/login', 'POST', { email: admin.email, password: TEST_PASSWORD, captcha: { ...proof, lot_number: lot } });
  assert.equal((await login('invalid')).status, 403);
  assert.equal((await login('test')).status, 403);
  assert.equal((await login('valid')).status, 200);
  assert.equal((await f.json('/api/feedback/guest', 'POST', { title: '问题', content: '描述' })).status, 201);
});

test('admin limits take effect across clients, account uploads, reads, and guest feedback', async t => {
  const f = await fixture(t, { trustProxy: true });
  const admin = await f.user({ role: 'admin' });
  const settings = await read(f, admin.cookie);
  const limits = { ...settings.limits, loginIp: 1, uploadUser: 1, readIp: 1, feedbackIp: 1 };
  const save = (current: typeof limits) => f.json(path, 'PATCH', { ...settings, limits: current }, admin.cookie);
  assert.equal((await save({ ...limits, readIp: 0 })).status, 400);
  assert.equal((await save(limits)).status, 200);
  const credentials = { email: admin.email, password: TEST_PASSWORD };
  assert.equal((await f.json('/api/auth/login', 'POST', credentials)).status, 200);
  const limited = await f.json('/api/mobile/v1/auth/login', 'POST', credentials);
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('Retry-After')) > 0);
  assert.equal((await f.json('/api/auth/login', 'POST', credentials, undefined, { 'X-Forwarded-For': '192.0.2.1' })).status, 200);
  const { image } = await (await f.upload(admin.cookie)).json();
  assert.equal((await f.upload(admin.cookie)).status, 429);
  assert.equal((await f.request('/i/' + image.id)).status, 200);
  assert.equal((await f.request('/a/no-avatar')).status, 429);
  assert.equal((await f.request('/s3/test/image.png')).status, 503);
  const issue = { title: '问题', content: '描述' };
  assert.equal((await f.json('/api/feedback/guest', 'POST', issue)).status, 201);
  assert.equal((await f.json('/api/account/feedback', 'POST', issue, admin.cookie)).status, 429);
  assert.equal((await save(settings.limits)).status, 200);
  assert.equal((await f.upload(admin.cookie)).status, 201);
});
