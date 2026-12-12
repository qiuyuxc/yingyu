import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import { serve } from '@hono/node-server';
import { DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { MiB, type HostedImage, type S3AccessEntry, type S3Connection } from '../shared/types.js';
import type { Row } from '../server/db.js';
import { fixture, PNG, staleTime, TEST_PASSWORD, webdav, type Fixture } from './helpers.js';

interface Issued {
  connection: S3Connection;
  credential: S3AccessEntry;
  secretAccessKey: string;
}

const credentialPath = '/api/account/s3-credentials';

async function issue(f: Fixture, cookie: string) {
  const response = await f.json(credentialPath, 'POST', { name: '博客评论' }, cookie);
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return await response.json() as Issued;
}

function objectUrl(issued: Issued, key: string) {
  return new URL(`${issued.connection.endpoint}/${issued.credential.bucket}/${key.split('/').map(encodeURIComponent).join('/')}`);
}

// Twikoo sends a literal SHA-256, signs these four headers and puts no query on the URL.
function twikooPut(url: URL, issued: Issued, body: Buffer = PNG, timestamp = new Date()) {
  const amzDate = timestamp.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = amzDate.slice(0, 8);
  const scope = `${date}/${issued.connection.region}/s3/aws4_request`;
  const payload = createHash('sha256').update(body).digest('hex');
  const signed = 'content-type;host;x-amz-content-sha256;x-amz-date';
  const canonical = `PUT\n${url.pathname}\n\ncontent-type:image/png\nhost:${url.host}\nx-amz-content-sha256:${payload}\nx-amz-date:${amzDate}\n\n${signed}\n${payload}`;
  const hmac = (key: Buffer | string, text: string) => createHmac('sha256', key).update(text).digest();
  const key = [date, issued.connection.region, 's3', 'aws4_request'].reduce(hmac, Buffer.from('AWS4' + issued.secretAccessKey));
  const signature = hmac(key, `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${createHash('sha256').update(canonical).digest('hex')}`).toString('hex');
  return {
    method: 'PUT', body: new Uint8Array(body), headers: {
      'Content-Type': 'image/png', 'x-amz-content-sha256': payload, 'x-amz-date': amzDate,
      Authorization: `AWS4-HMAC-SHA256 Credential=${issued.credential.accessKeyId}/${scope}, SignedHeaders=${signed}, Signature=${signature}`,
    },
  };
}

async function localServer(t: TestContext, f: Fixture) {
  const server = serve({ fetch: f.app.fetch, hostname: '127.0.0.1', port: 0 });
  await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

test('the AWS SDK can upload, read, head and delete images through a path-style endpoint', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const origin = await localServer(t, f);
  const issued = await issue(f, user.cookie);
  const { bucket: Bucket, accessKeyId } = issued.credential;
  const client = new S3Client({ ...issued.connection, endpoint: origin + '/s3', credentials: { accessKeyId, secretAccessKey: issued.secretAccessKey }, maxAttempts: 1 });
  t.after(() => client.destroy());
  assert.equal((await client.send(new HeadBucketCommand({ Bucket }))).BucketRegion, 'us-east-1');

  const Key = '评论/图 + 1.png';
  const upload = { Bucket, Key, Body: PNG, ContentType: 'image/png' };
  const put = await client.send(new PutObjectCommand(upload));
  assert.match(put.ETag!, /^"[0-9a-f]{64}"$/);
  assert.equal((await client.send(new PutObjectCommand(upload))).ETag, put.ETag);
  await assert.rejects(client.send(new PutObjectCommand({ ...upload, IfNoneMatch: '*' })), { name: 'PreconditionFailed' });
  await assert.rejects(client.send(new PutObjectCommand({ ...upload, Body: Buffer.concat([PNG, Buffer.of(1)]) })), { name: 'OperationAborted' });

  const publicUrl = objectUrl({ ...issued, connection: { ...issued.connection, endpoint: origin + '/s3' } }, Key);
  const head = await client.send(new HeadObjectCommand({ Bucket, Key }));
  assert.equal(head.ContentLength, PNG.length);
  assert.equal(head.ETag, put.ETag);
  const signed = await client.send(new GetObjectCommand({ Bucket, Key }));
  assert.deepEqual(Buffer.from(await signed.Body!.transformToByteArray()), PNG);
  const anonymous = await fetch(publicUrl);
  assert.equal(anonymous.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await anonymous.arrayBuffer()), PNG);
  assert.equal((await fetch(publicUrl, { method: 'HEAD' })).headers.get('content-length'), String(PNG.length));

  const { images, total } = await (await f.request('/api/images', { headers: { Cookie: user.cookie } })).json() as { images: HostedImage[]; total: number };
  assert.equal(total, 1);
  assert.equal(images[0].name, '图 + 1.png');
  assert.equal(images[0].visibility, 'public');
  assert.equal((await (await f.request('/api/auth/me', { headers: { Cookie: user.cookie } })).json()).user.usedBytes, PNG.length);
  assert.equal((await f.json(`/api/images/${images[0].id}`, 'PATCH', { visibility: 'private' }, user.cookie)).status, 200);
  assert.equal((await fetch(publicUrl)).status, 404);
  assert.equal((await client.send(new HeadObjectCommand({ Bucket, Key }))).ContentLength, PNG.length);
  assert.equal((await client.send(new DeleteObjectCommand({ Bucket, Key }))).$metadata.httpStatusCode, 204);
  assert.equal((await client.send(new DeleteObjectCommand({ Bucket, Key }))).$metadata.httpStatusCode, 204);
  assert.equal((await f.request(`/i/${images[0].id}`)).status, 404);
  assert.equal((await (await f.request('/api/auth/me', { headers: { Cookie: user.cookie } })).json()).user.usedBytes, 0);

  await client.send(new PutObjectCommand({ ...upload, ACL: 'private' }));
  assert.equal((await fetch(publicUrl)).status, 404);
  const privateHead = await client.send(new HeadObjectCommand({ Bucket, Key }));
  assert.equal(privateHead.ContentLength, PNG.length);
  const after = await (await f.request('/api/images', { headers: { Cookie: user.cookie } })).json();
  assert.equal(after.images[0].visibility, 'private');
  assert.equal((await f.json(`/api/images/${after.images[0].id}`, 'DELETE', {}, user.cookie)).status, 200);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM s3_objects').get()!.count, 0);
});

test('Twikoo-style uploads enforce signatures, image limits, bucket ownership and revocation', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const other = await f.user();
  const issued = await issue(f, user.cookie);
  const otherKey = await issue(f, other.cookie);
  const { bucket } = issued.credential;
  const url = objectUrl(issued, 'twikoo/comment.png');
  const upload = twikooPut(url, issued);
  assert.equal(issued.connection.endpoint, f.config.publicUrl + '/s3');
  assert.equal((await f.request(url.pathname, { method: 'PUT', headers: { Cookie: user.cookie }, body: new Uint8Array(PNG) })).status, 403);
  assert.equal((await f.request(url.pathname, twikooPut(url, otherKey))).status, 403);
  const expired = await f.request(url.pathname, twikooPut(url, issued, PNG, new Date(Date.now() - 20 * 60_000)));
  assert.match(await expired.text(), /<Code>RequestTimeTooSkewed<\/Code>/);
  const tampered = await f.request(url.pathname, { ...upload, body: new Uint8Array(Buffer.concat([PNG, Buffer.of(1)])) });
  assert.match(await tampered.text(), /<Code>XAmzContentSHA256Mismatch<\/Code>/);
  assert.equal((await f.request(url.pathname + '.other', upload)).status, 403);
  assert.equal((await f.request(url.pathname, twikooPut(url, issued, Buffer.from('not an image')))).status, 400);
  f.db.prepare("UPDATE settings SET value=? WHERE key='maxUploadBytes'").run(String(MiB));
  assert.equal((await f.request(url.pathname, twikooPut(url, issued, Buffer.alloc(MiB + 1)))).status, 413);

  assert.equal((await f.request(url.pathname, upload)).status, 200);
  const apiToken = (await (await f.json('/api/account/tokens', 'POST', { name: '脚本' }, user.cookie)).json()).token;
  const authorization = { Authorization: 'Bearer ' + apiToken };
  assert.equal((await f.request(credentialPath, { headers: authorization })).status, 403);
  assert.equal((await f.json(credentialPath, 'POST', { name: '无权限' }, undefined, authorization)).status, 403);
  assert.equal((await f.request(`${credentialPath}/${bucket}`, { method: 'DELETE', headers: authorization })).status, 403);
  assert.equal((await f.request(url.pathname, { method: 'PUT', headers: authorization, body: new Uint8Array(PNG) })).status, 403);
  const list = await f.request(credentialPath, { headers: { Cookie: user.cookie } });
  const listed = (await list.json()).credentials;
  assert.equal(listed.length, 1);
  assert.equal(listed[0].accessKeyId, issued.credential.accessKeyId);
  assert.ok(listed[0].lastUsedAt);
  assert.equal(listed[0].secretAccessKey, undefined);

  assert.equal((await f.json(`${credentialPath}/${bucket}`, 'DELETE', {}, other.cookie)).status, 200);
  assert.equal((await f.request(url.pathname, upload)).status, 200);
  assert.equal((await f.json(`${credentialPath}/${bucket}`, 'DELETE', {}, user.cookie)).status, 200);
  assert.equal((await f.request(url.pathname, upload)).status, 403);
  const commentImage = await f.request(url.pathname);
  assert.equal(commentImage.status, 200);
  assert.deepEqual(Buffer.from(await commentImage.arrayBuffer()), PNG);
});

test('Android sessions manage their own S3 credentials alongside the web account', async t => {
  const f = await fixture(t);
  const user = await f.user();
  const other = await f.user();
  const login = async (email: string) => {
    const response = await f.request('/api/mobile/v1/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: TEST_PASSWORD }),
    });
    assert.equal(response.status, 200);
    const { session } = await response.json();
    return { Authorization: `Bearer ${session.accessToken}` };
  };
  const headers = await login(user.email);
  const otherHeaders = await login(other.email);
  const creation = await f.request(credentialPath, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Android 评论图床' }),
  });
  assert.equal(creation.status, 201);
  assert.equal(creation.headers.get('cache-control'), 'no-store');
  assert.equal(creation.headers.get('set-cookie'), null);
  const issued = await creation.json() as Issued;
  assert.equal(issued.credential.name, 'Android 评论图床');
  assert.ok(issued.secretAccessKey);
  const revocation = `${credentialPath}/${issued.credential.bucket}`;

  for (const authorized of [headers, { Cookie: user.cookie }]) {
    const list = await f.request(credentialPath, { headers: authorized });
    assert.equal(list.status, 200);
    assert.deepEqual((await list.json()).credentials, [issued.credential]);
  }
  assert.deepEqual((await (await f.request(credentialPath, { headers: otherHeaders })).json()).credentials, []);
  assert.equal((await f.request(revocation, { method: 'DELETE', headers: otherHeaders })).status, 200);

  const image = objectUrl(issued, 'comments/android.png');
  const upload = twikooPut(image, issued);
  assert.equal((await f.request(image.pathname, upload)).status, 200);
  assert.equal((await f.request(revocation, { method: 'DELETE', headers })).status, 200);
  assert.equal((await f.request(image.pathname, upload)).status, 403);
  assert.deepEqual(Buffer.from(await (await f.request(image.pathname)).arrayBuffer()), PNG);
});

test('S3 and web uploads share reservations and storage failure cleanup', async t => {
  const f = await fixture(t);
  const admin = await f.user({ role: 'admin' });
  const user = await f.user({ quotaBytes: PNG.length * 2 });
  const issued = await issue(f, user.cookie);
  const original = objectUrl(issued, 'twikoo/local.png');
  assert.equal((await f.request(original.pathname, twikooPut(original, issued))).status, 200);
  const dav = await webdav(t, f);
  const next = objectUrl(issued, 'twikoo/dav.png');
  const gate = dav.blockNext('PUT');
  dav.control.failPut = dav.control.persistFailedPut = dav.control.failDelete = true;
  const pending = f.request(next.pathname, twikooPut(next, issued));
  await gate.entered;
  try {
    assert.equal((await f.request(next.pathname, twikooPut(next, issued))).status, 409);
    assert.equal((await f.upload(user.cookie)).status, 409);
  } finally { gate.release(); }
  assert.equal((await pending).status, 503);
  assert.equal((await f.request(next.pathname)).status, 404);
  const row = f.db.prepare("SELECT id,storage_id FROM images WHERE state='uploading'").get() as Row;
  assert.equal(row.storage_id, dav.id);
  f.db.prepare('UPDATE images SET state_changed_at=? WHERE id=?').run(staleTime(), row.id);
  dav.control.failPut = dav.control.failDelete = false;
  assert.equal((await f.json(`/api/admin/maintenance/${row.id}/cleanup`, 'POST', {}, admin.cookie)).status, 200);
  assert.equal((await f.request(next.pathname, twikooPut(next, issued))).status, 200);
  assert.deepEqual(Buffer.from(await (await f.request(next.pathname)).arrayBuffer()), PNG);
  assert.deepEqual(Buffer.from(await (await f.request(original.pathname)).arrayBuffer()), PNG);
  assert.equal((await (await f.request('/api/auth/me', { headers: { Cookie: user.cookie } })).json()).user.usedBytes, PNG.length * 2);
});
