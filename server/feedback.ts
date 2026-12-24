import { randomUUID } from 'node:crypto';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { feedbackStatuses, type FeedbackSummary, type FeedbackThread } from '../shared/types.js';
import { audit, now, transaction, type DB, type Row } from './db.js';
import { hashToken, newToken } from './security.js';

const message = z.string().trim().min(1, '请输入内容').max(3000, '请将内容控制在 3000 字内');
export const feedbackInput = z.object({
  title: z.string().trim().min(1, '请填写问题标题').max(100, '标题最多 100 字'),
  content: message, captcha: z.unknown().optional(),
});
export const feedbackReply = z.object({ content: message, lastMessageId: z.number().int().positive(), captcha: z.unknown().optional() });
export const feedbackState = z.object({ status: z.enum(['open', 'closed']), lastMessageId: z.number().int().positive() });
export const feedbackQuery = z.object({
  page: z.coerce.number().int().min(1).max(1000000).default(1), status: z.enum(feedbackStatuses).optional(),
});

type Reader = { id: string; userId: string } | { id: string; adminId: string } | { receipt: string };
const from = 'FROM feedback f LEFT JOIN users u ON f.user_id=u.id';
const columns = 'SELECT f.id,f.title,f.status,f.created_at,f.updated_at,u.name,u.email';
const missing = () => new HTTPException(404, { message: '未找到这条反馈，请检查查询码或登录账号' });

function summary(row: Row, admin: boolean): FeedbackSummary {
  const item: FeedbackSummary = {
    id: row.id, title: row.title, status: row.status, createdAt: row.created_at, updatedAt: row.updated_at,
  };
  if (admin) item.author = row.email ? { name: row.name, email: row.email } : null;
  return item;
}

export function createFeedbackService(db: DB) {
  const insert = db.prepare('INSERT INTO feedback_messages(feedback_id,staff,content,created_at) VALUES(?,?,?,?)');
  function list(query: z.infer<typeof feedbackQuery>, userId?: string) {
    const where: string[] = [];
    const args: string[] = [];
    if (userId) { where.push('f.user_id=?'); args.push(userId); }
    if (query.status) { where.push('f.status=?'); args.push(query.status); }
    const filter = where.length ? ' WHERE ' + where.join(' AND ') : '';
    const total = db.prepare('SELECT COUNT(*) AS total FROM feedback f' + filter).get(...args)!.total;
    const rows = db.prepare(`${columns} ${from}${filter} ORDER BY f.updated_at DESC,f.id DESC LIMIT 20 OFFSET ?`)
      .all(...args, (query.page - 1) * 20);
    return { items: rows.map(row => summary(row, !userId)), total, page: query.page };
  }

  function read(reader: Reader): FeedbackThread {
    let row;
    if ('receipt' in reader) {
      if (!/^[\w-]{43}$/.test(reader.receipt)) throw missing();
      row = db.prepare(`${columns} ${from} WHERE f.receipt_hash=?`).get(hashToken(reader.receipt));
    } else if ('userId' in reader) {
      row = db.prepare(`${columns} ${from} WHERE f.id=? AND f.user_id=?`).get(reader.id, reader.userId);
    } else {
      row = db.prepare(`${columns} ${from} WHERE f.id=?`).get(reader.id);
    }
    if (!row) throw missing();
    const messages = db.prepare('SELECT id,staff,content,created_at FROM feedback_messages WHERE feedback_id=? ORDER BY id').all(row.id) as Row[];
    return {
      ...summary(row, 'adminId' in reader),
      messages: messages.map(entry => ({ id: entry.id, staff: Boolean(entry.staff), content: entry.content, createdAt: entry.created_at })),
    };
  }

  function create(input: z.infer<typeof feedbackInput>, userId?: string) {
    const id = randomUUID();
    const receipt = userId ? undefined : newToken();
    return transaction(db, () => {
      const time = now();
      db.prepare("INSERT INTO feedback(id,user_id,receipt_hash,title,status,created_at,updated_at) VALUES(?,?,?,?,'open',?,?)")
        .run(id, userId ?? null, receipt ? hashToken(receipt) : null, input.title, time, time);
      insert.run(id, 0, input.content, time);
      const thread = read(userId ? { id, userId } : { receipt: receipt! });
      return { thread, receipt };
    });
  }

  function update(reader: Reader, input: z.infer<typeof feedbackReply> | z.infer<typeof feedbackState>) {
    return transaction(db, () => {
      const thread = read(reader);
      if (thread.messages.at(-1)?.id !== input.lastMessageId) {
        throw new HTTPException(409, { message: '反馈有新消息，请刷新后再操作' });
      }
      const time = now();
      const staff = 'adminId' in reader;
      let status;
      if ('content' in input) {
        if (thread.status === 'closed') throw new HTTPException(409, { message: '反馈已关闭，请新建反馈' });
        if (thread.messages.length >= 100) throw new HTTPException(409, { message: '此反馈已达到 100 条消息，请新建反馈' });
        insert.run(thread.id, Number(staff), input.content, time);
        status = staff ? 'answered' : 'open';
      } else {
        if (!staff) throw new HTTPException(403, { message: '需要管理员权限' });
        status = input.status;
      }
      db.prepare('UPDATE feedback SET status=?,updated_at=? WHERE id=?').run(status, time, thread.id);
      if (staff) audit(db, reader.adminId, 'feedback.update', thread.id, status);
      return { thread: read(reader) };
    });
  }

  return { list, read, create, update };
}
