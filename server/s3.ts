import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { HTTPException } from 'hono/http-exception';
import type { S3Connection, S3AccessEntry } from '../shared/types.js';
import type { AppConfig } from './config.js';
import { now, transaction, uploadSettings, type DB, type Row } from './db.js';
import type { createImageService } from './images.js';
import { decryptConfig, encryptConfig, equalSecret, RateLimitError } from './security.js';
import type { createProtectionService } from './protection.js';

const region = 'us-east-1';
const algorithm = 'AWS4-HMAC-SHA256';
const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const hexDigest = /^[a-f0-9]{64}$/;
const unsigned = 'UNSIGNED-PAYLOAD';
const objectOperations: Partial<Record<string, string>> = { PUT: 'PutObject', GET: 'GetObject', HEAD: 'HeadObject', DELETE: 'DeleteObject' };

class S3Error extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

const httpErrors: Partial<Record<number, string>> = {
  400: 'InvalidRequest', 403: 'AccessDenied', 409: 'OperationAborted', 412: 'PreconditionFailed',
  413: 'EntityTooLarge', 429: 'SlowDown', 502: 'ServiceUnavailable', 503: 'ServiceUnavailable',
};

function errorResponse(error: unknown) {
  let failure: S3Error;
  if (error instanceof S3Error) {
    failure = error;
  } else if (error instanceof HTTPException && httpErrors[error.status]) {
    const status = [429, 502].includes(error.status) ? 503 : error.status;
    failure = new S3Error(status, httpErrors[error.status]!, error.message);
  } else {
    console.error('S3 请求处理失败', error instanceof Error ? error.name : 'UnknownError');
    failure = new S3Error(500, 'InternalError', '服务暂时不可用');
  }
  const { code, status, message } = failure;
  const escaped = message.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${escaped}</Message></Error>`, {
    status, headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'no-store',
      ...(error instanceof RateLimitError ? { 'Retry-After': String(error.retryAfter) } : {}) },
  });
}

function targetKey(path: string) {
  const match = /^\/s3\/([a-z0-9-]+)(?:\/(.*))?$/.exec(path);
  if (!match) throw new S3Error(501, 'NotImplemented', '此端点仅支持指定存储桶的图片操作');
  let key: string;
  try { key = decodeURIComponent(match[2] || ''); }
  catch { throw new S3Error(400, 'InvalidArgument', '对象键编码无效'); }
  if (Buffer.byteLength(key) > 1024 || /[\u0000-\u001f\u007f\\]/.test(key) || key.split('/').some(part => part === '.' || part === '..')) {
    throw new S3Error(400, 'InvalidArgument', '对象键无效');
  }
  return { bucket: match[1], key };
}

function verifySignature(db: DB, config: AppConfig, request: Request, url: URL) {
  const invalidSignature = () => new S3Error(403, 'SignatureDoesNotMatch', 'S3 请求签名无效');
  const match = /^AWS4-HMAC-SHA256 Credential=(YY[0-9A-F]{20})\/(\d{8})\/([a-z0-9-]+)\/s3\/aws4_request,\s*SignedHeaders=([a-z0-9;-]+),\s*Signature=([a-f0-9]{64})$/.exec(request.headers.get('Authorization') || '');
  if (!match) throw invalidSignature();
  const [, accessKeyId, date, signingRegion, signedHeaders, signature] = match;
  if (signingRegion !== region) throw new S3Error(400, 'AuthorizationHeaderMalformed', `签名 Region 应为 ${region}`);

  const amzDate = request.headers.get('x-amz-date') || '';
  const parts = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(amzDate);
  if (!parts || !amzDate.startsWith(date)) throw invalidSignature();
  const timestamp = new Date(`${parts[1]}-${parts[2]}-${parts[3]}T${parts[4]}:${parts[5]}:${parts[6]}Z`);
  if (Number.isNaN(timestamp.getTime()) || timestamp.toISOString().replace(/[:-]|\.\d{3}/g, '') !== amzDate) throw invalidSignature();
  if (Math.abs(Date.now() - timestamp.getTime()) > 15 * 60_000) {
    throw new S3Error(403, 'RequestTimeTooSkewed', 'S3 请求时间与服务器时间偏差过大');
  }

  const payloadHash = request.headers.get('x-amz-content-sha256') || '';
  if (payloadHash !== unsigned && !hexDigest.test(payloadHash)) {
    throw new S3Error(400, 'InvalidRequest', '请使用普通的单次 S3 请求，支持 SHA-256 或 UNSIGNED-PAYLOAD');
  }
  const names = signedHeaders.split(';');
  if (!names.includes('host') || !names.includes('x-amz-date') || names.some((name, index) => !name || (index > 0 && names[index - 1] >= name))) {
    throw invalidSignature();
  }
  for (const name of request.headers.keys()) {
    if ((name === 'x-amz-acl' || name === 'content-md5' || name === 'if-none-match' || name.startsWith('x-amz-checksum-')) && !names.includes(name)) {
      throw invalidSignature();
    }
  }
  const headers = names.map(name => {
    const value = name === 'host' ? request.headers.get('host') ?? url.host : request.headers.get(name);
    if (value === null) throw invalidSignature();
    return `${name}:${value.trim().replace(/\s+/g, ' ')}\n`;
  }).join('');
  const credential = db.prepare(`SELECT k.bucket,k.user_id,k.secret_config FROM s3_credentials k JOIN users u ON u.id=k.user_id
    WHERE k.access_key_id=? AND u.status='active' AND u.email_verified_at IS NOT NULL`).get(accessKeyId) as Row | undefined;
  if (!credential) throw new S3Error(403, 'InvalidAccessKeyId', 'S3 Access Key ID 无效或已撤销');

  // S3 signs the escaped path as sent, including the endpoint prefix.
  const canonical = [request.method, url.pathname, url.search.slice(1), headers, signedHeaders, payloadHash].join('\n');
  const scope = `${date}/${region}/s3/aws4_request`;
  const toSign = [algorithm, amzDate, scope, sha256(canonical)].join('\n');
  const { secretAccessKey } = decryptConfig(credential.secret_config, config.encryptionKey) as { secretAccessKey: string };
  const mac = (key: string | Buffer, value: string) => createHmac('sha256', key).update(value).digest();
  const signingKey = mac(mac(mac(mac(`AWS4${secretAccessKey}`, date), region), 's3'), 'aws4_request');
  const expected = createHmac('sha256', signingKey).update(toSign).digest('hex');
  if (!equalSecret(signature, expected)) throw invalidSignature();
  return { bucket: credential.bucket as string, userId: credential.user_id as string, payloadHash };
}

async function readUpload(request: Request, maxBytes: number) {
  const declared = request.headers.get('Content-Length');
  const length = declared === null ? null : Number(declared);
  if (declared !== null && (!/^\d+$/.test(declared) || !Number.isSafeInteger(length))) {
    throw new S3Error(400, 'InvalidArgument', 'Content-Length 无效');
  }
  const tooLarge = () => new S3Error(413, 'EntityTooLarge', '图片超过本站的单张上传上限');
  if (length !== null && length > maxBytes) throw tooLarge();
  if (!request.body) throw new S3Error(400, 'InvalidRequest', '图片内容为空');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read().catch(() => {
        throw new S3Error(400, 'IncompleteBody', '图片内容未接收完整');
      });
      if (done) break;
      size += value.length;
      if (size > maxBytes) throw tooLarge();
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  if (length !== null && size !== length) throw new S3Error(400, 'IncompleteBody', '图片内容与 Content-Length 不一致');
  if (!size) throw new S3Error(400, 'InvalidRequest', '图片内容为空');
  return Buffer.concat(chunks, size);
}

function checkUploadChecksums(request: Request, body: Buffer, etag: string) {
  const checksums: Record<string, () => string> = {
    'content-md5': () => createHash('md5').update(body).digest('base64'),
    'x-amz-checksum-sha256': () => Buffer.from(etag, 'hex').toString('base64'),
    'x-amz-checksum-crc32': () => {
      const value = Buffer.alloc(4);
      value.writeUInt32BE(crc32(body));
      return value.toString('base64');
    },
  };
  const result = new Headers();
  for (const [header, value] of request.headers) {
    if (header !== 'content-md5' && !header.startsWith('x-amz-checksum-')) continue;
    if (!checksums[header]) throw new S3Error(501, 'NotImplemented', '此端点不支持该校验算法');
    if (checksums[header]() !== value) throw new S3Error(400, 'BadDigest', '图片与请求校验和不一致');
    if (header !== 'content-md5') result.set(header, value);
  }
  return result;
}

export function createS3Service(db: DB, config: AppConfig, images: ReturnType<typeof createImageService>, hit: ReturnType<typeof createProtectionService>['hit']) {
  const connection: S3Connection = { endpoint: `${config.publicUrl}/s3`, region, forcePathStyle: true };
  const list = (userId: string) => ({
    connection,
    credentials: db.prepare(`SELECT bucket,name,access_key_id AS accessKeyId,created_at AS createdAt,last_used_at AS lastUsedAt
      FROM s3_credentials WHERE user_id=? ORDER BY created_at DESC,bucket`).all(userId) as unknown as S3AccessEntry[],
  });
  const issue = (userId: string, sessionHash: string, name: string) => transaction(db, () => {
    const active = db.prepare(`SELECT 1 FROM sessions s JOIN users u ON u.id=s.user_id
      WHERE s.token_hash=? AND s.user_id=? AND s.expires_at>? AND u.status='active' AND u.email_verified_at IS NOT NULL`).get(sessionHash, userId, now());
    if (!active) throw new HTTPException(401, { message: '登录已失效，请重新登录' });
    const count = db.prepare('SELECT COUNT(*) AS count FROM s3_credentials WHERE user_id=?').get(userId) as { count: number };
    if (count.count >= 10) throw new HTTPException(400, { message: '最多创建 10 个 S3 上传凭据' });
    const entry = {
      bucket: `yy-${randomUUID()}`, accessKeyId: `YY${randomBytes(10).toString('hex').toUpperCase()}`,
      name, createdAt: now(), lastUsedAt: null,
    } satisfies S3AccessEntry;
    const secretAccessKey = randomBytes(30).toString('base64url');
    db.prepare('INSERT INTO s3_credentials(bucket,user_id,name,access_key_id,secret_config,created_at) VALUES(?,?,?,?,?,?)')
      .run(entry.bucket, userId, name, entry.accessKeyId, encryptConfig({ secretAccessKey }, config.encryptionKey), entry.createdAt);
    return { connection, credential: entry, secretAccessKey };
  });
  const revoke = (userId: string, bucket: string) => db.prepare('DELETE FROM s3_credentials WHERE user_id=? AND bucket=?').run(userId, bucket);

  async function handle(request: Request, ip: string) {
    try {
      const url = new URL(request.url);
      const { bucket, key } = targetKey(url.pathname);
      const method = request.method;
      if (method === 'GET' || method === 'HEAD') hit('readIp', ip);
      const operation = key ? objectOperations[method] : method === 'HEAD' ? 'HeadBucket' : undefined;
      if (!operation || (url.search && url.search !== `?x-id=${operation}`) || request.headers.has('x-amz-copy-source')) {
        throw new S3Error(501, 'NotImplemented', '此端点支持单张图片的 PUT、GET、HEAD、DELETE 和 HeadBucket');
      }
      const auth = request.headers.has('Authorization') ? verifySignature(db, config, request, url) : undefined;
      if (auth ? auth.bucket !== bucket : !key || (method !== 'GET' && method !== 'HEAD')) {
        throw new S3Error(403, 'AccessDenied', '需要对此存储桶有效的 S3 签名');
      }
      if (auth) db.prepare('UPDATE s3_credentials SET last_used_at=? WHERE bucket=?').run(now(), bucket);
      const headers = new Headers({ 'Cache-Control': 'no-store' });
      if (!key) {
        headers.set('x-amz-bucket-region', region);
        return new Response(null, { headers });
      }
      if (method === 'PUT' && auth) {
        hit('uploadUser', auth.userId);
        const acl = request.headers.get('x-amz-acl');
        if ((acl !== null && acl !== 'public-read' && acl !== 'private') || [...request.headers.keys()].some(name => name.startsWith('x-amz-grant-'))) {
          throw new S3Error(400, 'InvalidArgument', '图片 ACL 仅支持 public-read 和 private');
        }
        const ifNoneMatch = request.headers.get('If-None-Match');
        if ((ifNoneMatch !== null && ifNoneMatch !== '*') || request.headers.has('If-Match')) {
          throw new S3Error(501, 'NotImplemented', '条件上传支持 If-None-Match: *');
        }
        const buffer = await readUpload(request, uploadSettings(db).settings.maxUploadBytes);
        const etag = sha256(buffer);
        if (auth.payloadHash !== unsigned && auth.payloadHash !== etag) {
          throw new S3Error(400, 'XAmzContentSHA256Mismatch', '图片与签名中的 SHA-256 不一致');
        }
        const checksums = checkUploadChecksums(request, buffer, etag);
        await images.upload(auth.userId, buffer, {
          name: key.split('/').at(-1)!, visibility: acl === 'private' ? 'private' : 'public',
          s3: { bucket, key, etag, createOnly: ifNoneMatch === '*' },
        });
        checksums.set('ETag', `"${etag}"`);
        checksums.set('Cache-Control', 'no-store');
        return new Response(null, { headers: checksums });
      }
      const object = images.s3Object(bucket, key);
      if (method === 'DELETE' && auth) {
        if (object) await images.remove(object, auth.userId);
        return new Response(null, { status: 204, headers });
      }
      if (!object || object.state !== 'ready' || object.owner_status !== 'active' || (!auth && object.visibility !== 'public')) {
        throw new S3Error(404, 'NoSuchKey', '图片不存在');
      }
      headers.set('Content-Type', object.mime);
      headers.set('Content-Length', String(object.size));
      headers.set('Last-Modified', new Date(object.created_at).toUTCString());
      headers.set('ETag', `"${object.etag}"`);
      if (!auth) headers.set('Cache-Control', 'public, max-age=60');
      headers.set('Vary', 'Authorization');
      const body = method === 'HEAD' ? null : await images.read(object);
      return new Response(body as BodyInit | null, { headers });
    } catch (error) {
      return errorResponse(error);
    }
  }

  return { list, issue, revoke, handle };
}
