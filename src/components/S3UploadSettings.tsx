import { useState, type FormEvent } from 'react';
import { Copy, KeyRound, Plus, Trash2 } from 'lucide-react';
import type { S3Connection, S3AccessEntry } from '../../shared/types';
import { api, copyText, errorMessage, formatDate, useResource } from '../api';
import { useToast } from '../context';
import { ConnectionEndpoint } from './ConnectionEndpoint';
import { Button, Confirm, Dialog, ErrorState, Loading } from './ui';

interface CredentialList { connection: S3Connection; credentials: S3AccessEntry[] }
interface IssuedCredential { connection: S3Connection; credential: S3AccessEntry; secretAccessKey: string }
const path = '/api/account/s3-credentials';

export function S3UploadSettings() {
  const resource = useResource<CredentialList>(path);
  const toast = useToast();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<IssuedCredential | null>(null);
  const [revoking, setRevoking] = useState<S3AccessEntry | null>(null);
  const connection = resource.data?.connection;

  async function create(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      setIssued(await api<IssuedCredential>(path, { method: 'POST', body: { name } }));
      setName('');
      resource.refresh();
    } catch (error) { toast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }

  async function revoke() {
    if (!revoking) return;
    setBusy(true);
    try {
      await api(path + '/' + revoking.bucket, { method: 'DELETE' });
      setRevoking(null);
      resource.refresh();
      toast('S3 上传凭据已撤销');
    } catch (error) { toast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }

  const configuration = issued && [
    'IMAGE_CDN=s3',
    `S3_ENDPOINT=${issued.connection.endpoint}`,
    `S3_BUCKET=${issued.credential.bucket}`,
    `S3_REGION=${issued.connection.region}`,
    `S3_ACCESS_KEY_ID=${issued.credential.accessKeyId}`,
    `S3_SECRET_ACCESS_KEY=${issued.secretAccessKey}`,
    `S3_FORCE_PATH_STYLE=${issued.connection.forcePathStyle}`,
  ].join('\n');

  return <section className="settings-panel glass token-panel" id="s3-upload" aria-labelledby="s3-upload-heading">
    <div className="panel-heading"><div><h3 id="s3-upload-heading"><KeyRound size={15} />S3 上传凭据</h3><p>用于 Twikoo 等客户端签名上传。图片默认公开，计入你的空间配额。</p></div></div>
    {connection && <ConnectionEndpoint label="S3 端点（Endpoint）" address={connection.endpoint}>
      Region {connection.region} · 路径式寻址{connection.forcePathStyle ? '开启' : '关闭'}
    </ConnectionEndpoint>}
    <form className="token-create" onSubmit={create}>
      <input aria-label="S3 凭据名称" required maxLength={40} value={name} onChange={event => setName(event.target.value)} placeholder="例如：博客评论" />
      <Button type="submit" busy={busy}><Plus size={13} />创建 S3 凭据</Button>
    </form>
    {resource.loading ? <Loading /> : resource.error ? <ErrorState error={resource.error} retry={resource.refresh} /> :
      resource.data?.credentials.length ? <div className="token-list">
        {resource.data.credentials.map(entry => <div key={entry.bucket}>
          <span className="token-icon"><KeyRound size={15} /></span>
          <div><strong>{entry.name}</strong><small>Bucket · {entry.bucket}</small><small>Access Key ID · {entry.accessKeyId}</small><small>{entry.lastUsedAt ? '最近使用 ' + formatDate(entry.lastUsedAt, true) : '尚未使用'}</small></div>
          <Button variant="ghost" aria-label={'撤销 S3 凭据 ' + entry.name} onClick={() => setRevoking(entry)}><Trash2 size={14} /></Button>
        </div>)}
      </div> : <p className="token-empty">还没有 S3 上传凭据。</p>}
    {resource.data && <details className="api-help"><summary>如何接入 Twikoo？</summary>
      <p>在 Twikoo 管理面板将图床选为 S3，再填入新建凭据时显示的参数。S3_CDN_URL 留空即可直接使用映屿的图片链接。</p>
    </details>}
    <Dialog open={Boolean(issued)} onClose={() => setIssued(null)} title="S3 上传凭据已创建" subtitle="密钥仅显示一次，请填入 Twikoo 管理面板或其他服务端客户端。">
      {configuration && <div className="token-reveal">
        <textarea readOnly value={configuration} aria-label="S3 连接配置" rows={8} />
        <Button className="full-width" onClick={async () => {
          try { await copyText(configuration); toast('S3 配置已复制'); }
          catch (error) { toast(errorMessage(error), 'error'); }
        }}><Copy size={13} />复制 S3 配置</Button>
      </div>}
      <div className="dialog-actions"><Button variant="primary" onClick={() => setIssued(null)}>已保存，关闭</Button></div>
    </Dialog>
    <Confirm open={Boolean(revoking)} onClose={() => setRevoking(null)} onConfirm={() => void revoke()} busy={busy} title="撤销这个 S3 上传凭据？" confirmLabel="确认撤销">
      新的签名请求将失效，已有公开图片链接仍可访问。可在“我的图片”中更改可见性或删除图片。
    </Confirm>
  </section>;
}
