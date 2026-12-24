import { randomUUID } from 'node:crypto';
import { HTTPException } from 'hono/http-exception';
import { telegramUploadLimit, type ImageVisibility } from '../shared/types.js';
import { audit, now, transaction, type DB, type Row } from './db.js';
import { inspectImage } from './image.js';
import type { ObjectStore } from './storage.js';

interface UploadOptions {
  name: string;
  visibility: ImageVisibility;
  albumId?: string | null;
  s3?: { bucket: string; key: string; etag: string; createOnly: boolean };
}

export function createImageService(db: DB, storeFor: (storageId: string) => ObjectStore) {
  const s3Object = (bucket: string, key: string) => db.prepare(`
    SELECT i.*,o.etag,u.status AS owner_status FROM s3_objects o
    JOIN images i ON i.id=o.image_id JOIN users u ON u.id=i.user_id
    WHERE o.bucket=? AND o.object_key=?
  `).get(bucket, key) as Row | undefined;

  async function upload(userId: string, buffer: Buffer, options: UploadOptions) {
    const { visibility, albumId = null, s3 } = options;
    const info = inspectImage(buffer);
    if (albumId && !db.prepare('SELECT id FROM albums WHERE id=? AND user_id=?').get(albumId, userId)) {
      throw new HTTPException(400, { message: '相册不存在' });
    }
    const id = randomUUID();
    const objectKey = `${userId}/${id}.${info.ext}`;
    const filename = options.name.replace(/[\u0000-\u001f\u007f/\\]/g, '_').slice(0, 200) || `image.${info.ext}`;
    const size = buffer.length;
    const target = transaction(db, () => {
      if (s3) {
        if (!db.prepare('SELECT 1 FROM s3_credentials WHERE bucket=? AND user_id=?').get(s3.bucket, userId)) {
          throw new HTTPException(403, { message: 'S3 凭据已撤销' });
        }
        const existing = s3Object(s3.bucket, s3.key);
        if (existing) {
          if (s3.createOnly) throw new HTTPException(412, { message: '对象键已存在' });
          if (existing.state !== 'ready' || existing.etag !== s3.etag || existing.visibility !== visibility) {
            throw new HTTPException(409, { message: '对象键已存在或正在处理，请使用其他对象键' });
          }
          return { existing };
        }
      }
      const provider = db.prepare('SELECT id,kind FROM storage_providers WHERE active=1').get() as Row | undefined;
      if (!provider) throw new HTTPException(503, { message: '管理员尚未启用存储' });
      if (provider.kind === 'telegram' && size > telegramUploadLimit) throw new HTTPException(413, { message: 'Telegram 单张图片不能超过 20 MB' });
      const reserved = db.prepare("UPDATE users SET reserved_bytes=reserved_bytes+? WHERE id=? AND status='active' AND used_bytes+reserved_bytes+?<=quota_bytes").run(size, userId, size);
      if (!reserved.changes) throw new HTTPException(409, { message: '剩余配额不足，请先释放空间或申请扩容' });
      const startedAt = now();
      db.prepare('INSERT INTO images(id,user_id,storage_id,object_key,name,size,mime,width,height,album_id,visibility,created_at,state_changed_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(id, userId, provider.id, objectKey, filename, size, info.mime, info.width, info.height, albumId, visibility, startedAt, startedAt);
      if (s3) db.prepare('INSERT INTO s3_objects(bucket,object_key,image_id,etag) VALUES(?,?,?,?)').run(s3.bucket, s3.key, id, s3.etag);
      return { storageId: provider.id };
    });
    if (target.existing) return target.existing;

    let store: ObjectStore | undefined;
    try {
      store = storeFor(target.storageId);
      await store.put(objectKey, buffer, info.mime);
      transaction(db, () => {
        const finished = db.prepare("UPDATE images SET state='ready',state_changed_at=? WHERE id=? AND state='uploading'").run(now(), id);
        if (!finished.changes) throw new Error('上传记录已经被清理');
        db.prepare('UPDATE users SET reserved_bytes=reserved_bytes-?,used_bytes=used_bytes+? WHERE id=?').run(size, size, userId);
      });
    } catch {
      // Keep the reservation if the provider may still have the object.
      try {
        await (store ?? storeFor(target.storageId)).delete(objectKey);
        transaction(db, () => {
          const removed = db.prepare("DELETE FROM images WHERE id=? AND state='uploading'").run(id);
          if (removed.changes) db.prepare('UPDATE users SET reserved_bytes=reserved_bytes-? WHERE id=?').run(size, userId);
        });
      } catch {
        audit(db, null, 'storage.cleanup.pending', id, '上传未完成，保留空间预留等待重试清理');
      }
      throw new HTTPException(502, { message: '存储写入失败，请联系管理员检查存储连接' });
    }
    return db.prepare('SELECT i.*,s.name AS storage_name FROM images i JOIN storage_providers s ON s.id=i.storage_id WHERE i.id=?').get(id) as Row;
  }

  async function remove(row: Row, actorId: string) {
    if (row.state !== 'ready') throw new HTTPException(409, { message: '图片正在处理，请稍后再试' });
    const startedAt = now();
    const lock = db.prepare("UPDATE images SET state='deleting',state_changed_at=? WHERE id=? AND state='ready'").run(startedAt, row.id);
    if (!lock.changes) throw new HTTPException(409, { message: '图片正在处理，请稍后再试' });
    try {
      await storeFor(row.storage_id).delete(row.object_key);
    } catch {
      db.prepare("UPDATE images SET state='ready',state_changed_at=? WHERE id=? AND state='deleting' AND state_changed_at=?").run(now(), row.id, startedAt);
      throw new HTTPException(502, { message: '存储删除失败，配额保持原值，请稍后重试' });
    }
    transaction(db, () => {
      const removed = db.prepare("DELETE FROM images WHERE id=? AND state='deleting' AND state_changed_at=?").run(row.id, startedAt);
      if (removed.changes) {
        db.prepare('UPDATE users SET used_bytes=used_bytes-? WHERE id=?').run(row.size, row.user_id);
        audit(db, actorId, 'image.delete', row.id, row.name);
      }
    });
  }

  async function read(row: Row) {
    try { return await storeFor(row.storage_id).get(row.object_key); }
    catch { throw new HTTPException(502, { message: '图片暂时无法读取' }); }
  }

  return { upload, remove, read, s3Object };
}
