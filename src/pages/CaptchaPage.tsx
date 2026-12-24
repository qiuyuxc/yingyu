import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { captchaActions, type CaptchaProof, type ProtectionSettings } from '../../shared/types';
import { api, errorMessage, useResource } from '../api';
import { useAuth } from '../context';
import { CaptchaWidget } from '../components/Captcha';
import { Button, Loading } from '../components/ui';

// Android opens this page without credentials. Only the short-lived proof
// returns to the native form. Administrators can also test a saved draft here.
export function CaptchaPage() {
  const { user, site } = useAuth();
  const [params] = useSearchParams();
  const testing = params.get('action') === 'test' && user?.role === 'admin';
  const action = testing ? 'test' : captchaActions.find(name => name === params.get('action'));
  const resource = useResource<ProtectionSettings>(testing ? '/api/admin/protection' : null);
  const [proof, setProof] = useState<CaptchaProof | null>(null);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (proof && action && action !== 'test') {
      window.location.replace('yingyu-verify://complete#' + encodeURIComponent(JSON.stringify({ action, proof })));
    }
  }, [proof, action]);

  async function test() {
    setBusy(true);
    setError('');
    try {
      await api('/api/admin/protection/test', { method: 'POST', body: { captcha: proof } });
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
      setProof(null);
      setRevision(n => n + 1);
    } finally { setBusy(false); }
  }

  if (resource.loading) return <Loading />;
  const config = testing ? resource.data?.captcha : site?.captcha;
  const available = action === 'test' ? resource.data?.captcha.hasSecret : action && config?.actions.includes(action);
  return <main className="email-account-page"><section className="glass settings-panel form-stack">
    <h2>{testing ? '测试人机验证' : '人机验证'}</h2>
    {done ? <p role="status">验证成功，服务端已确认。可以关闭此页面。</p> :
      available && config && action ? <>
        <CaptchaWidget key={revision} config={config} action={action} onProof={setProof} />
        {testing && <Button variant="primary" disabled={!proof} busy={busy} onClick={test}>验证已保存的配置</Button>}
      </> : <p>{resource.error || '当前操作未配置验证，请返回并重试。'}</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </section></main>;
}
