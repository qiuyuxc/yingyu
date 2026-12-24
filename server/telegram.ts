import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { telegramUploadLimit, type StorageConfig } from '../shared/types.js';
import type { DB } from './db.js';
import { decryptConfig, encryptConfig } from './security.js';
import type { ObjectStore } from './storage.js';

export interface TelegramContext { db: DB; storageId: string; encryptionKey: Buffer }

export function validateTelegram(config: StorageConfig) {
  if (!config.botToken || !/^\d{5,20}:[A-Za-z0-9_-]{20,128}$/.test(config.botToken)) {
    throw new HTTPException(400, { message: '请填写有效的 Telegram Bot Token' });
  }
  if (!config.chatId || !/^(?:-?[1-9]\d{0,15}|@[a-zA-Z][a-zA-Z0-9_]{4,31})$/.test(config.chatId)) {
    throw new HTTPException(400, { message: '请填写数字聊天 ID 或 @频道名' });
  }
  if (config.endpoint) throw new HTTPException(400, { message: 'Telegram 使用官方 Bot API 地址' });
}

const messageSchema = z.object({
  message_id: z.number().int().positive(), date: z.number().int().positive(),
  chat: z.object({ id: z.number().int() }), document: z.object({ file_id: z.string().min(1) }),
});

interface TelegramObject {
  chatId: number;
  messageId: number;
  sentAt: number;
  fileId: string;
  key: string;
  iv: string;
  tag: string;
  size: number;
}

const apiHost = 'https://api.telegram.org';

export function createTelegramStore(config: StorageConfig, context: TelegramContext): ObjectStore {
  const { db, storageId, encryptionKey } = context;
  const token = config.botToken!;
  const lookup = (key: string): TelegramObject | undefined => {
    const row = db.prepare('SELECT metadata FROM telegram_objects WHERE storage_id=? AND object_key=?').get(storageId, key);
    if (row) return decryptConfig(String(row.metadata), encryptionKey);
  };

  async function call(method: 'sendDocument' | 'getFile' | 'deleteMessage', body: FormData | URLSearchParams) {
    const signal = AbortSignal.timeout(60_000);
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(`${apiHost}/bot${token}/${method}`, { method: 'POST', body, signal, redirect: 'error' });
      const result = await response.json();
      if (response.ok && result.ok === true) return result.result;
      if (method === 'deleteMessage' && response.status === 400 && /message to delete not found/i.test(result.description)) return true;
      const wait = result.parameters?.retry_after;
      // Only a definite rate-limit rejection is safe to repeat for sendDocument.
      if (response.status !== 429 || attempt >= 2 || !Number.isInteger(wait) || wait < 1 || wait > 10) {
        throw new Error('Telegram 存储请求失败');
      }
      await delay(wait * 1000, undefined, { signal });
    }
  }

  async function removeMessage(file: TelegramObject) {
    // Bot API deletes expire after 48 hours. Older messages contain only ciphertext.
    if (Date.now() >= (file.sentAt + 48 * 3600) * 1000) return;
    const result = await call('deleteMessage', new URLSearchParams({ chat_id: String(file.chatId), message_id: String(file.messageId) }));
    if (result !== true) throw new Error('Telegram 消息删除失败');
  }

  return {
    async put(objectKey, data) {
      if (data.length > telegramUploadLimit) throw new HTTPException(413, { message: 'Telegram 单个文件不能超过 20 MB' });
      if (lookup(objectKey)) throw new Error('Telegram 对象已存在');
      // Keep the key and authentication tag off Telegram, including for public images
      // that the owner may later make private. Ciphertext has the same size as data.
      const key = randomBytes(32);
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from(objectKey));
      const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);
      const body = new FormData();
      body.set('chat_id', config.chatId!);
      body.set('disable_notification', 'true');
      body.set('disable_content_type_detection', 'true');
      body.set('document', new Blob([encrypted], { type: 'application/octet-stream' }), 'yingyu.bin');
      const message = messageSchema.parse(await call('sendDocument', body));
      const file: TelegramObject = {
        chatId: message.chat.id, messageId: message.message_id, sentAt: message.date, fileId: message.document.file_id,
        key: key.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), size: data.length,
      };
      try {
        db.prepare('INSERT INTO telegram_objects(storage_id,object_key,metadata) VALUES(?,?,?)')
          .run(storageId, objectKey, encryptConfig(file, encryptionKey));
      } catch (error) {
        await removeMessage(file).catch(() => {});
        throw error;
      }
    },

    async get(objectKey) {
      const file = lookup(objectKey);
      if (!file) throw new Error('Telegram 文件记录不存在');
      const result = await call('getFile', new URLSearchParams({ file_id: file.fileId }));
      const path = result?.file_path;
      if (typeof path !== 'string' || !/^[\w./-]+$/.test(path) || path.split('/').some(part => !part || part === '..' || part === '.')) {
        throw new Error('Telegram 文件路径无效');
      }
      const response = await fetch(`${apiHost}/file/bot${token}/${path}`, { redirect: 'error', signal: AbortSignal.timeout(60_000) });
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw new Error('Telegram 文件读取失败');
      }
      const decipher = createDecipheriv('aes-256-gcm', Buffer.from(file.key, 'base64'), Buffer.from(file.iv, 'base64'));
      decipher.setAAD(Buffer.from(objectKey));
      decipher.setAuthTag(Buffer.from(file.tag, 'base64'));
      const chunks: Buffer[] = [];
      let size = 0;
      const reader = response.body.getReader();
      while (true) {
        const { done, value: chunk } = await reader.read();
        if (done) break;
        size += chunk.length;
        if (size > file.size) {
          await reader.cancel();
          throw new Error('Telegram 文件大小不符');
        }
        chunks.push(decipher.update(chunk));
      }
      if (size !== file.size) throw new Error('Telegram 文件不完整');
      chunks.push(decipher.final());
      return Buffer.concat(chunks);
    },

    async delete(key) {
      const file = lookup(key);
      if (!file) return;
      await removeMessage(file);
      db.prepare('DELETE FROM telegram_objects WHERE storage_id=? AND object_key=?').run(storageId, key);
    },
  };
}
