import { useState, type FormEvent } from 'react';
import { ExternalLink, Gauge, Save, ShieldCheck } from 'lucide-react';
import { captchaActions, rateRuleNames, rateRules, type CaptchaAction, type ProtectionSettings } from '../../shared/types';
import { api, errorMessage, useResource } from '../api';
import { Button, ErrorState, Loading, PageHeading, Switch } from '../components/ui';
import { useAuth, useToast } from '../context';

const actions: Record<CaptchaAction, string> = { login: '登录', register: '注册', feedback: '提交反馈与追问' };

export function AdminProtectionPage() {
  const resource = useResource<ProtectionSettings>('/api/admin/protection');
  return <>
    <PageHeading title="安全与防刷" />
    {resource.loading ? <Loading /> : resource.error ? <ErrorState error={resource.error} retry={resource.refresh} /> :
      resource.data && <ProtectionForm initial={resource.data} />}
  </>;
}

function ProtectionForm({ initial }: { initial: ProtectionSettings }) {
  const { site, refreshSite } = useAuth();
  const toast = useToast();
  const [saved, setSaved] = useState(initial.captcha);
  const [captcha, setCaptcha] = useState(initial.captcha);
  const [secret, setSecret] = useState('');
  const [limits, setLimits] = useState(initial.limits);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const cap = captcha.provider === 'cap';
  const hasSecret = saved.hasSecret && saved.provider === captcha.provider && saved.siteKey === captcha.siteKey.trim()
    && saved.endpoint === captcha.endpoint.trim().replace(/\/+$/, '');
  const needsKeys = captcha.enabled || Boolean(captcha.siteKey || captcha.endpoint || secret);

  function toggleAction(action: CaptchaAction) {
    const selected = captcha.actions.includes(action);
    setCaptcha({ ...captcha, actions: selected ? captcha.actions.filter(item => item !== action) : [...captcha.actions, action] });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await api<ProtectionSettings>('/api/admin/protection', {
        method: 'PATCH', body: { limits, captcha: { ...captcha, secret } },
      });
      setSecret('');
      setSaved(result.captcha);
      setCaptcha(result.captcha);
      setLimits(result.limits);
      toast('安全设置已保存');
      // A different widget provider or Cap origin needs the new document policy.
      const next = result.captcha.enabled ? result.captcha : undefined;
      if (next?.provider !== site?.captcha?.provider || next?.endpoint !== site?.captcha?.endpoint) {
        window.location.reload();
      } else {
        void refreshSite().catch(err => toast(errorMessage(err), 'error'));
      }
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  }

  return <form className="protection-form" onSubmit={save}>
    <section className="settings-panel glass">
      <div className="panel-heading"><h3><ShieldCheck size={17} />人机验证</h3></div>
      <div className="setting-row"><div><strong>启用人机验证</strong><p>可先保存并测试配置，验证通过后再启用。</p></div>
        <Switch label="启用人机验证" checked={captcha.enabled} onChange={enabled => setCaptcha({ ...captcha, enabled })} />
      </div>
      <div className="form-stack">
        <label>验证服务<select value={captcha.provider} onChange={event => {
          const provider = event.target.value === 'cap' ? 'cap' : 'geetest';
          setSecret('');
          setCaptcha({ ...captcha, provider, endpoint: '', siteKey: '' });
        }}><option value="cap">Cap（自托管）</option><option value="geetest">极验 4.0</option></select></label>
        {cap && <label>Cap 实例地址<input type="url" required={needsKeys} maxLength={500} placeholder="https://cap.example.com"
          value={captcha.endpoint} onChange={event => setCaptcha({ ...captcha, endpoint: event.target.value })} />
          <small>填写实例根地址，在 Cap 中允许本站域名访问。</small></label>}
        <label>{cap ? 'Site Key' : '验证 ID（Captcha ID）'}
          <input value={captcha.siteKey} required={needsKeys} maxLength={128} autoComplete="off"
            onChange={event => setCaptcha({ ...captcha, siteKey: event.target.value })} />
        </label>
        <label>{cap ? '站点私钥（Secret Key）' : '验证私钥（Captcha Key）'}
          <input type="password" value={secret} required={needsKeys && !hasSecret} maxLength={2048} autoComplete="new-password"
            placeholder={hasSecret ? '已设置，留空保留' : '填写服务商提供的私钥'} onChange={event => setSecret(event.target.value)} />
        </label>
        <div role="group" aria-label="验证场景">
          <span className="field-caption">验证场景</span>
          <div className="captcha-actions">{captchaActions.map(action => <label key={action}>
            <input type="checkbox" checked={captcha.actions.includes(action)} onChange={() => toggleAction(action)} />{actions[action]}
          </label>)}</div>
        </div>
        {hasSecret && !secret && <a href="/captcha?action=test" target="_blank" rel="noopener" className="button">
          测试已保存的配置<ExternalLink size={13} />
        </a>}
      </div>
    </section>
    <section className="settings-panel glass">
      <div className="panel-heading"><div><h3><Gauge size={17} />请求限流</h3>
        <p>按时间段累计请求。网页、App 和 S3 上传共用账号限额。</p></div></div>
      <div className="rate-rules">{rateRuleNames.map(name => {
        const rule = rateRules[name];
        const period = rule.minutes === 1 ? '分钟' : rule.minutes === 60 ? '小时' : `${rule.minutes} 分钟`;
        return <label key={name}>
          <span>{rule.label}</span>
          <input type="number" aria-label={rule.label} required min={1} max={100000} step={1}
            value={limits[name] || ''} onChange={event => setLimits({ ...limits, [name]: Number(event.target.value) })} />
          <small>次 / {period}</small>
        </label>;
      })}</div>
    </section>
    <div className="settings-save">
      {error && <p role="alert" className="form-error">{error}</p>}
      <Button type="submit" variant="primary" busy={busy}><Save size={14} />保存安全设置</Button>
    </div>
  </form>;
}
