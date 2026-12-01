import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { ArrowUpRight, RefreshCw } from 'lucide-react';
import { version } from '../../package.json';
import { useToast } from './ToastProvider';

type ReleaseUpdate = { latest_version: string; available: boolean };
type CachedResult = ReleaseUpdate & { checkedAt: number };
const checkInterval = 6 * 60 * 60 * 1000;
const cacheKey = `vana-release-check:${version}`;
const notifiedKey = 'vana-release-notified';

function readCache(): CachedResult | null {
  try {
    const entry = JSON.parse(localStorage.getItem(cacheKey) ?? 'null');
    if (entry && /^\d+\.\d+\.\d+$/.test(entry.latest_version) &&
      typeof entry.available === 'boolean' && Number.isFinite(entry.checkedAt) && entry.checkedAt <= Date.now()) return entry;
  } catch { /* A blocked store only affects caching. */ }
  return null;
}

const Updates = createContext<{
  result: CachedResult | null;
  checking: boolean;
  error: boolean;
  check: (manual?: boolean) => Promise<void>;
} | null>(null);

export function ReleaseUpdatesProvider({ children }: { children: ReactNode }) {
  const [result, setResult] = useState(readCache);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState(false);
  const pending = useRef(false);
  const notified = useRef<string | null>(null);
  const { info } = useToast();

  const check = useCallback(async (manual = false) => {
    if (pending.current || (!manual && Date.now() - (readCache()?.checkedAt ?? 0) < checkInterval)) return;
    pending.current = true;
    setChecking(true);
    setError(false);
    try {
      const next = await invoke<ReleaseUpdate>('check_release_update');
      const entry = { ...next, checkedAt: Date.now() };
      setResult(entry);
      try { localStorage.setItem(cacheKey, JSON.stringify(entry)); } catch { /* Cache is optional. */ }
      if (entry.available && !manual && notified.current !== entry.latest_version) {
        notified.current = entry.latest_version;
        let previous = '';
        try { previous = localStorage.getItem(notifiedKey) ?? ''; } catch { /* Use the in-memory marker. */ }
        if (previous !== entry.latest_version) {
          info(`Vana ${entry.latest_version} 已发布。可在设置中查看更新。`);
          try { localStorage.setItem(notifiedKey, entry.latest_version); } catch { /* The notice was shown. */ }
        }
      }
    } catch {
      setError(true);
    } finally {
      pending.current = false;
      setChecking(false);
    }
  }, [info]);

  useEffect(() => {
    const startup = window.setTimeout(() => void check(), 1500);
    const periodic = window.setInterval(() => void check(), checkInterval);
    return () => { window.clearTimeout(startup); window.clearInterval(periodic); };
  }, [check]);

  return <Updates.Provider value={{ result, checking, error, check }}>{children}</Updates.Provider>;
}

export function ReleaseUpdatesSection() {
  const updates = useContext(Updates);
  const toast = useToast();
  if (!updates) return null;
  const { result, checking, error, check } = updates;
  return <section className="preference-section" aria-labelledby="release-updates-title">
    <h2 id="release-updates-title">应用更新</h2>
    <p className="preference-description">当前版本 {version}</p>
    <div className="mt-4 flex flex-wrap gap-2">
      <button type="button" className="ui-button" disabled={checking} onClick={() => void check(true)}>
        <RefreshCw size={15} aria-hidden="true" />{checking ? '正在检查…' : '检查更新'}
      </button>
      {result?.available && <a href="https://github.com/oneder2/Vana/releases/latest" target="_blank" rel="noreferrer" className="ui-button ui-button-primary" onClick={event => {
        if (!isTauri()) return;
        event.preventDefault();
        void invoke('open_release_download').catch(() => toast.error('无法打开版本下载页。'));
      }}>查看发布与下载<ArrowUpRight size={15} aria-hidden="true" /></a>}
    </div>
    {error && <p role="status" className="preference-description">暂时无法检查更新，请稍后重试。</p>}
    {result && <p role="status" className="preference-description">
      {result.available ? `有新版本 ${result.latest_version} 可用` : `最新正式版 ${result.latest_version}`}
      <span className="block">上次检查 {new Date(result.checkedAt).toLocaleString()}</span>
    </p>}
  </section>;
}
