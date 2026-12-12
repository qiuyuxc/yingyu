import type { ReactNode } from 'react';
import { Copy } from 'lucide-react';
import { copyText, errorMessage } from '../api';
import { useToast } from '../context';
import { Button } from './ui';

export function ConnectionEndpoint({ label, address, children }: { label: string; address: string; children?: ReactNode }) {
  const toast = useToast();

  async function copy() {
    try { await copyText(address); toast('端点已复制'); }
    catch (error) { toast(errorMessage(error), 'error'); }
  }

  return <div className="connection-endpoint">
    <div><strong>{label}</strong><code className="connection-endpoint-address">{address}</code></div>
    <Button type="button" className="button-small" onClick={() => void copy()}><Copy size={13} />复制端点</Button>
    {children && <div className="connection-endpoint-meta">{children}</div>}
  </div>;
}
