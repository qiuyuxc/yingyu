import { useEffect, useRef, useState } from 'react';
import type { CaptchaAction, CaptchaProof, PublicCaptcha } from '../../shared/types';
import { useAuth } from '../context';
import { Button } from './ui';
import capWasm from '@cap.js/wasm/browser/cap_wasm_bg.wasm?url';
import hashWasm from '@cap.js/wasm/browser/hashwx.wasm?url';

interface Geetest {
  appendTo: (element: HTMLElement) => void;
  onReady: (callback: () => void) => void;
  onSuccess: (callback: () => void) => void;
  onError: (callback: () => void) => void;
  getValidate: () => Exclude<CaptchaProof, string> | false;
  destroy: () => void;
}

type InitGeetest = (options: {
  captchaId: string; product: 'popup'; protocol: 'https://'; language: 'zho';
  nativeButton: { width: string; height: string }; onError: () => void; offlineCb: () => void;
}, ready: (instance: Geetest) => void) => void;

declare global {
  interface Window { initGeetest4?: InitGeetest }
}

let geetestScript: Promise<InitGeetest> | undefined;
function loadGeetest() {
  if (window.initGeetest4) return Promise.resolve(window.initGeetest4);
  geetestScript ??= new Promise<InitGeetest>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      clearTimeout(timeout);
      script.remove();
      geetestScript = undefined;
      reject(new Error('极验加载失败'));
    };
    const timeout = window.setTimeout(fail, 15000);
    script.src = 'https://static.geetest.com/v4/gt4.js';
    script.onload = () => {
      clearTimeout(timeout);
      if (window.initGeetest4) resolve(window.initGeetest4);
      else fail();
    };
    script.onerror = fail;
    document.head.append(script);
  });
  return geetestScript;
}

interface WidgetProps {
  config: PublicCaptcha;
  action: CaptchaAction | 'test';
  onProof: (proof: CaptchaProof | null) => void;
}

export function CaptchaWidget({ config, action, onProof }: WidgetProps) {
  const container = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  const { provider, endpoint, siteKey } = config;
  useEffect(() => {
    const host = container.current!;
    let disposed = false;
    let geetest: Geetest | undefined;
    const fail = () => {
      if (disposed) return;
      onProof(null);
      setPhase('error');
    };
    setPhase('loading');
    onProof(null);
    async function mount() {
      if (provider === 'cap') {
        window.CAP_SCRIPT_NONCE = document.querySelector<HTMLScriptElement>('script[nonce]')?.nonce;
        window.CAP_CUSTOM_WASM_URL = new URL(capWasm, location.origin).href;
        window.CAP_CUSTOM_HASHWX_URL = new URL(hashWasm, location.origin).href;
        window.CAP_ISOLATE = true;
        await import('cap-widget');
        if (disposed) return;
        const widget = document.createElement('cap-widget');
        widget.setAttribute('data-cap-api-endpoint', `${endpoint}/${siteKey}/`);
        widget.setAttribute('data-cap-action', action);
        widget.setAttribute('data-cap-lang', 'zh-cn');
        widget.addEventListener('solve', event => { if (!disposed) onProof(event.detail.token); });
        widget.addEventListener('reset', () => { if (!disposed) onProof(null); });
        widget.addEventListener('error', fail);
        host.append(widget);
        setPhase('ready');
        return;
      }
      const init = await loadGeetest();
      if (disposed) return;
      init({
        captchaId: siteKey, product: 'popup', protocol: 'https://', language: 'zho',
        nativeButton: { width: '100%', height: '46px' }, onError: fail, offlineCb: fail,
      }, instance => {
        if (disposed) { instance.destroy(); return; }
        geetest = instance;
        instance.onReady(() => { if (!disposed) setPhase('ready'); });
        instance.onSuccess(() => {
          const proof = instance.getValidate();
          if (!disposed) onProof(proof || null);
        });
        instance.onError(fail);
        instance.appendTo(host);
      });
    }
    void mount().catch(fail);
    return () => {
      disposed = true;
      geetest?.destroy();
      host.replaceChildren();
    };
  }, [provider, endpoint, siteKey, action, attempt, onProof]);

  return <div className="captcha-field" role="group" aria-label="人机验证">
    <div ref={container} hidden={phase === 'error'} />
    {phase === 'loading' && <small role="status">正在加载人机验证…</small>}
    {phase === 'error' && <div className="captcha-retry">
      <span role="alert">人机验证暂时不可用</span>
      <Button type="button" className="button-small" onClick={() => setAttempt(n => n + 1)}>重新加载</Button>
    </div>}
  </div>;
}

export function useCaptcha(action: CaptchaAction, active = true) {
  const { site } = useAuth();
  const [proof, setProof] = useState<CaptchaProof | null>(null);
  const [revision, setRevision] = useState(0);
  const config = active && site?.captcha?.actions.includes(action) ? site.captcha : undefined;
  return {
    proof: config ? proof : undefined,
    ready: !config || Boolean(proof),
    reset() { setProof(null); setRevision(value => value + 1); },
    field: config && <CaptchaWidget key={`${action}-${revision}`} config={config} action={action} onProof={setProof} />,
  };
}
