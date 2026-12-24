import { createHmac } from 'node:crypto';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import {
  captchaActions, rateRuleNames, rateRules, type CaptchaAction, type ProtectionSettings, type PublicCaptcha, type RateRule,
} from '../shared/types.js';
import type { AppConfig } from './config.js';
import { audit, transaction, type DB } from './db.js';
import { decryptConfig, encryptConfig, hashToken, RateLimiter } from './security.js';

export const protectionSchema = z.object({
  limits: z.record(z.enum(rateRuleNames), z.number().int().min(1).max(100000)),
  captcha: z.object({
    enabled: z.boolean(),
    provider: z.enum(['cap', 'geetest']),
    siteKey: z.string().trim().max(128).regex(/^[a-zA-Z0-9_-]*$/, '站点密钥格式有误'),
    endpoint: z.string().trim().max(500),
    secret: z.string().trim().max(2048).default(''),
    actions: z.array(z.enum(captchaActions)).max(captchaActions.length),
  }),
});
type Settings = z.infer<typeof protectionSchema>;
const defaultSettings: Settings = {
  limits: Object.fromEntries(rateRuleNames.map(name => [name, rateRules[name].limit])) as Settings['limits'],
  captcha: { enabled: false, provider: 'cap', siteKey: '', secret: '', endpoint: '', actions: [...captchaActions] },
};

function capEndpoint(value: string, production: boolean) {
  let url: URL;
  try { url = new URL(value); } catch { throw new HTTPException(400, { message: '请填写 Cap 实例地址' }); }
  const local = !production && url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !local) || url.username || url.password || /[?#]/.test(value)) {
    throw new HTTPException(400, { message: 'Cap 地址应使用 HTTPS，可含路径前缀，请去掉账号、查询参数和片段' });
  }
  return url.href.replace(/\/+$/, '');
}

const geetestProof = z.object({
  lot_number: z.string().trim().min(1).max(128), captcha_output: z.string().min(1).max(8192),
  pass_token: z.string().min(1).max(1024), gen_time: z.union([z.string().regex(/^\d{1,16}$/), z.number().int().positive().transform(String)]),
});

const invalidProof = () => new HTTPException(403, { message: '人机验证未通过或已过期，请重新验证' });

async function verifyRemote(url: string, body: URLSearchParams | string) {
  try {
    const response = await fetch(url, {
      method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: typeof body === 'string' ? { 'Content-Type': 'application/json' } : undefined,
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 400 || response.status === 403) throw invalidProof();
      throw new Error('验证码服务异常');
    }
    return await response.json();
  } catch (error) {
    if (error instanceof HTTPException) throw error;
    throw new HTTPException(503, { message: '人机验证服务暂时不可用，请稍后重试' });
  }
}

export function createProtectionService(db: DB, config: AppConfig) {
  const limiter = new RateLimiter();
  const query = db.prepare('SELECT config FROM protection_config WHERE id=1');
  let previous: string | undefined;
  let settings = defaultSettings;
  function current() {
    const stored = query.get()?.config as string | undefined;
    if (stored !== previous) {
      settings = stored ? decryptConfig(stored, config.encryptionKey) : defaultSettings;
      previous = stored;
    }
    return settings;
  }

  function adminSettings(): ProtectionSettings {
    const { limits, captcha } = current();
    const { secret, ...safe } = captcha;
    return { limits, captcha: { ...safe, hasSecret: Boolean(secret) } };
  }

  function publicCaptcha(): PublicCaptcha | undefined {
    const { enabled, provider, siteKey, endpoint, actions } = current().captcha;
    if (enabled) return { provider, siteKey, endpoint, actions };
  }

  function save(input: Settings, actorId: string) {
    const captcha = input.captcha;
    captcha.endpoint = captcha.provider === 'cap' && captcha.endpoint ? capEndpoint(captcha.endpoint, config.production) : '';
    captcha.actions = [...new Set(captcha.actions)];
    const old = current().captcha;
    if (!captcha.secret && old.provider === captcha.provider && old.siteKey === captcha.siteKey && old.endpoint === captcha.endpoint) {
      captcha.secret = old.secret;
    }
    if (captcha.enabled && !captcha.actions.length) throw new HTTPException(400, { message: '请至少选择一个需要验证的操作' });
    const configured = captcha.enabled || captcha.siteKey || captcha.endpoint || captcha.secret;
    if (configured && (!captcha.siteKey || !captcha.secret || (captcha.provider === 'cap' && !captcha.endpoint))) {
      throw new HTTPException(400, { message: '请补全人机验证配置。更换服务、地址或站点标识时需要重新填写私钥' });
    }
    transaction(db, () => {
      db.prepare('INSERT INTO protection_config(id,config) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET config=excluded.config')
        .run(encryptConfig(input, config.encryptionKey));
      audit(db, actorId, 'protection.update', 'site', captcha.enabled ? `启用 ${captcha.provider} 验证并更新限流` : '更新限流，关闭人机验证');
    });
    return adminSettings();
  }

  function hit(rule: RateRule, identity: string) {
    limiter.hit(`${rule}:${identity}`, current().limits[rule], rateRules[rule].minutes * 60_000);
  }

  async function verify(action: CaptchaAction | 'test', proof: unknown) {
    const captcha = current().captcha;
    if (action !== 'test' && (!captcha.enabled || !captcha.actions.includes(action))) return;
    if (!captcha.secret) throw new HTTPException(400, { message: '请先保存人机验证配置' });
    const { provider, siteKey, secret, endpoint } = captcha;
    let digest: string;
    if (provider === 'cap') {
      if (typeof proof !== 'string' || !proof || proof.trim() !== proof || proof.length > 4096) throw invalidProof();
      const result = await verifyRemote(`${endpoint}/${siteKey}/siteverify`, JSON.stringify({ secret, response: proof, action }));
      if (result?.success !== true || (result.action !== undefined && result.action !== action)) throw invalidProof();
      digest = hashToken(`cap:${siteKey}:${proof}`);
    } else {
      const parsed = geetestProof.safeParse(proof);
      if (!parsed.success) throw invalidProof();
      const signToken = createHmac('sha256', secret).update(parsed.data.lot_number).digest('hex');
      const result = await verifyRemote(`https://gcaptcha4.geetest.com/validate?captcha_id=${siteKey}`,
        new URLSearchParams({ ...parsed.data, sign_token: signToken }));
      if (result?.result !== 'success' || (result.captcha_args?.lot_number && result.captcha_args.lot_number !== parsed.data.lot_number)) {
        throw invalidProof();
      }
      digest = hashToken(`geetest:${siteKey}:${parsed.data.lot_number}`);
    }
    // A provider may accept simultaneous validations. Consume each successful proof once, across clients and actions.
    const claimed = transaction(db, () => {
      const now = Date.now();
      db.prepare('DELETE FROM captcha_uses WHERE expires<=?').run(now);
      return db.prepare('INSERT OR IGNORE INTO captcha_uses(digest,expires) VALUES(?,?)').run(digest, now + 2 * 3600_000).changes;
    });
    if (!claimed) throw invalidProof();
  }

  return { hit, verify, save, publicCaptcha, adminSettings };
}
