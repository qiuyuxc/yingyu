import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Copy, MessageSquareText, Plus, RefreshCw, Send } from 'lucide-react';
import { feedbackStatuses, type FeedbackStatus, type FeedbackSummary, type FeedbackThread } from '../../shared/types';
import { api, ApiError, copyText, errorMessage, formatDate, useResource } from '../api';
import { useAuth, useToast } from '../context';
import { useCaptcha } from '../components/Captcha';
import { Button, EmptyState, ErrorState, Loading, PageHeading, Pagination } from '../components/ui';

type Mode = 'guest' | 'account' | 'admin';
type ListResult = { items: FeedbackSummary[]; total: number };
type ThreadResult = { thread: FeedbackThread; receipt?: string };
const paths: Record<Mode, string> = { guest: '/api/feedback/guest', account: '/api/account/feedback', admin: '/api/admin/feedback' };
const labels = { open: '待回复', answered: '已回复', closed: '已关闭' };

function Status({ status }: { status: FeedbackStatus }) {
  const variant = { open: 'amber', answered: 'green', closed: 'neutral' };
  return <span className={`badge ${variant[status]}`}>{labels[status]}</span>;
}

function author(item: FeedbackSummary) {
  return item.author ? `${item.author.name} · ${item.author.email}` : '访客';
}

export function FeedbackPage({ mode }: { mode: Mode }) {
  const { user, refreshSite } = useAuth();
  const toast = useToast();
  const guest = mode === 'guest';
  const admin = mode === 'admin';
  const base = paths[mode];
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState('');
  const [creating, setCreating] = useState(guest);
  const [thread, setThread] = useState<FeedbackThread | null>(null);
  const [receipt, setReceipt] = useState('');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const listing = !creating && !thread;
  const query = new URLSearchParams({ page: String(page), ...(filter && { status: filter }) });
  const resource = useResource<ListResult>(listing && !guest ? `${base}?${query}` : null);
  const captcha = useCaptcha('feedback', !admin && (creating || Boolean(thread && thread.status !== 'closed')));
  const headers = guest ? { 'X-Feedback-Code': receipt.trim() } : undefined;
  const detailPath = (id: string) => guest ? base : `${base}/${id}`;

  function changeView(create: boolean) {
    setThread(null);
    setCreating(create);
    setTitle('');
    setContent('');
    setError('');
    captcha.reset();
  }

  async function load(id: string) {
    if (busy) return;
    if (guest && !/^[\w-]{43}$/.test(receipt.trim())) {
      setError('请检查反馈查询码是否完整');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await api<ThreadResult>(detailPath(id), { headers });
      setThread(result.thread);
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !captcha.ready) return;
    setBusy(true);
    setError('');
    try {
      const url = thread ? `${detailPath(thread.id)}/replies` : base;
      const result = await api<ThreadResult>(url, {
        method: 'POST', headers: thread ? headers : undefined,
        body: { title, content, lastMessageId: thread?.messages.at(-1)?.id, captcha: captcha.proof },
      });
      if (result.receipt) setReceipt(result.receipt);
      if (creating) { setPage(1); setFilter(''); }
      setCreating(false);
      setThread(result.thread);
      setContent('');
      toast(thread ? '消息已发送' : '反馈已提交');
    } catch (err) {
      setError(errorMessage(err));
      if (err instanceof ApiError && err.status === 403) void refreshSite().catch(() => {});
    }
    finally { setBusy(false); captcha.reset(); }
  }

  async function changeStatus() {
    if (!admin || !thread || busy) return;
    setBusy(true);
    setError('');
    try {
      const status = thread.status === 'closed' ? 'open' : 'closed';
      const result = await api<ThreadResult>(detailPath(thread.id), {
        method: 'PATCH', body: { status, lastMessageId: thread.messages.at(-1)?.id },
      });
      setThread(result.thread);
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  }

  let action;
  if (listing && !admin) {
    action = <Button variant="primary" disabled={busy} onClick={() => changeView(true)}><Plus size={14} />新建反馈</Button>;
  } else if (guest && creating) {
    action = <Button disabled={busy} onClick={() => changeView(false)}>查询反馈</Button>;
  } else if (!listing) {
    action = <Button disabled={busy} onClick={() => changeView(false)}><ArrowLeft size={13} />{guest ? '查询其他反馈' : '返回列表'}</Button>;
  }

  const view = <>
    <PageHeading title={admin ? '反馈管理' : '问题反馈'} action={action} />
    <section className="feedback-panel settings-panel glass">
      {guest && listing && <form className="form-stack" onSubmit={event => { event.preventDefault(); void load(''); }}>
        <label>反馈查询码<input value={receipt} required autoComplete="off" maxLength={60} disabled={busy}
          placeholder="粘贴提交时获得的查询码" onChange={event => setReceipt(event.target.value)} /></label>
        <Button type="submit" variant="primary" busy={busy}>查看回复</Button>
      </form>}
      {!guest && listing && <>
        <div className="feedback-toolbar">
          <select aria-label="反馈状态" value={filter} disabled={busy} onChange={event => { setPage(1); setFilter(event.target.value); setError(''); }}>
            <option value="">全部反馈</option>
            {feedbackStatuses.map(status => <option key={status} value={status}>{labels[status]}</option>)}
          </select>
          <Button className="button-small" disabled={busy} onClick={resource.refresh}><RefreshCw size={13} />刷新</Button>
        </div>
        {resource.loading ? <Loading /> : resource.error ? <ErrorState error={resource.error} retry={resource.refresh} /> :
          !resource.data?.items.length ? <EmptyState icon={<MessageSquareText size={25} />} title={filter ? '没有符合条件的反馈' : '暂无反馈'}
            description={admin ? '用户和访客提交的问题会出现在这里。' : '遇到问题可以在这里联系站点管理员，查看回复和处理进度。'} /> :
          <div className="feedback-list">{resource.data.items.map(item =>
            <button key={item.id} type="button" disabled={busy} onClick={() => void load(item.id)}>
              <span><strong>{item.title}</strong><small>{admin && `${author(item)} · `}更新于 {formatDate(item.updatedAt, true)}</small></span>
              <Status status={item.status} /><ArrowRight size={14} />
            </button>
          )}</div>}
        <Pagination page={page} total={resource.data?.total || 0} size={20} onPage={setPage} />
      </>}
      {thread && <>
        <div className="feedback-toolbar">
          <div className="feedback-heading"><h2>{thread.title}</h2><Status status={thread.status} /></div>
          <div className="feedback-actions">
            <Button className="button-small" disabled={busy} onClick={() => void load(thread.id)}><RefreshCw size={13} />刷新</Button>
            {admin && <Button className="button-small" disabled={busy} onClick={changeStatus}>{thread.status === 'closed' ? '重新打开' : '关闭反馈'}</Button>}
          </div>
        </div>
        {admin && <p className="panel-description">{author(thread)}</p>}
        {guest && <div className="connection-endpoint">
          <div><strong>请保存查询码，凭此码查看回复和追问</strong><code className="connection-endpoint-address">{receipt.trim()}</code></div>
          <Button className="button-small" onClick={() => copyText(receipt.trim()).then(() => toast('查询码已复制')).catch(err => toast(errorMessage(err), 'error'))}>
            <Copy size={13} />复制查询码
          </Button>
        </div>}
        <div className="feedback-messages">{thread.messages.map(message => <article key={message.id} className={message.staff ? 'staff' : ''}>
          <div><strong>{message.staff ? '站点管理员' : admin ? thread.author?.name || '访客' : '我'}</strong><time dateTime={message.createdAt}>{formatDate(message.createdAt, true)}</time></div>
          <p>{message.content}</p>
        </article>)}</div>
      </>}
      {(creating || (thread && thread.status !== 'closed')) && <form className="form-stack" onSubmit={submit}>
        {creating && <label>问题标题<input required maxLength={100} value={title} disabled={busy} onChange={event => setTitle(event.target.value)} placeholder="简述遇到的问题" /></label>}
        <label>{creating ? '问题描述' : admin ? '回复用户' : '补充说明'}
          <textarea required rows={creating ? 6 : 3} maxLength={3000} value={content} disabled={busy} onChange={event => setContent(event.target.value)}
            placeholder={creating ? '发生了什么？可以提供操作步骤和报错信息，请勿填写密码或密钥。' : '输入消息'} />
          {creating && <small>{guest ? '提交后会生成专属查询码，请妥善保存。' : '管理员回复后，可在这里查看处理进度。'}</small>}
        </label>
        {captcha.field}
        <Button type="submit" variant="primary" disabled={!captcha.ready} busy={busy}><Send size={14} />{creating ? '提交反馈' : admin ? '发送回复' : '发送补充'}</Button>
      </form>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </section>
    {!admin && <Link className="feedback-switch" to={guest ? user ? '/app/feedback' : '/login' : '/feedback'}>
      {guest ? user ? '查看账号反馈' : '返回登录' : '凭查询码查看访客反馈'}<ArrowRight size={13} />
    </Link>}
  </>;
  if (guest) return <main className="guest-feedback"><Link to="/" className="back-link"><ArrowLeft size={13} />返回首页</Link>{view}</main>;
  return view;
}
