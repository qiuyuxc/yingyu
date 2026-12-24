import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { existsSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import type { Context } from 'hono';
import { loadConfig } from './config.js';
import { openDatabase } from './db.js';
import { createApp } from './app.js';
import { createAvatarService } from './avatars.js';
import { createProtectionService } from './protection.js';

const config=loadConfig();
const db=openDatabase(config.dataDir);
const protection = createProtectionService(db, config);
const app=createApp(db,config,protection);
const avatarMaintenance=createAvatarService(db,config);
let sweeping:Promise<void>|undefined;
let stopping=false;
function sweepAvatars() {
  if(sweeping||stopping) return;
  sweeping=avatarMaintenance.sweep().catch(error=>console.error('头像清理任务未完成:',error.name)).finally(()=>{sweeping=undefined;});
}
const avatarTimer=setInterval(sweepAvatars,60_000);
avatarTimer.unref();sweepAvatars();
if (existsSync('./dist/index.html')) {
  const template = readFileSync('./dist/index.html', 'utf8');
  function servePage(c: Context) {
    const captcha = c.req.path === '/captcha' ? protection.adminSettings().captcha : protection.publicCaptcha();
    let scripts = "'self'";
    let connections = "'self'";
    let frames = "'self'";
    let styles = "'self' 'unsafe-inline'";
    let html = template;
    if (captcha?.provider === 'cap' && captcha.endpoint) {
      const nonce = randomBytes(18).toString('base64');
      scripts += ` 'nonce-${nonce}' 'wasm-unsafe-eval'`;
      connections += ` ${new URL(captcha.endpoint).origin}`;
      html = html.replace('<script type="module"', `<script nonce="${nonce}" type="module"`);
    } else if (captcha?.provider === 'geetest') {
      const sources = ' https://*.geetest.com https://*.geevisit.com';
      scripts += sources;
      connections += sources;
      frames += sources;
      styles += sources;
    }
    c.header('Content-Security-Policy', [
      "default-src 'self'", `script-src ${scripts}`, `style-src ${styles}`, "img-src 'self' blob: data: https:",
      "font-src 'self'", `connect-src ${connections}`, `frame-src ${frames}`, "worker-src 'self' blob:",
      "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'",
    ].join('; '));
    c.header('Cache-Control', 'no-store');
    return c.html(html);
  }
  app.on('GET', ['/', '/index.html'], servePage);
  app.use('*',serveStatic({ root:'./dist' }));
  app.get('*',c=>{
    if (c.req.path.startsWith('/api/') || c.req.path.startsWith('/i/') || c.req.path.startsWith('/a/')) return c.json({ error:'接口不存在' },404);
    return servePage(c);
  });
}
const port=Number(process.env.PORT||8787);
const host=process.env.HOST||'127.0.0.1';
const server=serve({ fetch:app.fetch,port,hostname:host },()=>console.log(`映屿服务运行于 http://${host}:${port}`));
function shutdown() { stopping=true;clearInterval(avatarTimer);server.close(()=>{ void (sweeping||Promise.resolve()).finally(()=>{db.close();process.exit(0);}); }); }
process.once('SIGINT',shutdown);
process.once('SIGTERM',shutdown);
