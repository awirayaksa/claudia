/**
 * An artifact of the conversation, at one of its versions. HTML, SVG and
 * React render on the sandbox origin (sandbox/artifact.html) in a
 * script-only sandboxed frame, so the code can't reach the app, its cookies
 * or the network; documents and diagrams render like a reply; other code is
 * shown as code. "Changes" compares a version with the one before.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { artifactFileName, lineDiff, type ArtifactEntry } from '@/utils/artifacts';
import { MarkdownRenderer } from '@/components/chat/MarkdownRenderer';
import { usePublicConfigQuery } from '../api/rtk-api';
import { CloseIcon } from '../components/icons';
import { saveBlob } from './download';
import { copyText } from '@/utils/clipboard';

const LIVE = new Set(['html', 'svg', 'react']);

export function ArtifactPanel({
  entry,
  version,
  onVersion,
  onClose,
}: {
  entry: ArtifactEntry;
  /** 1-based. */
  version: number;
  onVersion: (version: number) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { data: config } = usePublicConfigQuery();
  const sandbox = config?.sandboxOrigin ?? null;
  const frame = useRef<HTMLIFrameElement>(null);
  const count = entry.versions.length;
  const current = entry.versions[Math.min(Math.max(version, 1), count) - 1];
  const artifact = current.artifact;
  const live = LIVE.has(artifact.kind);
  const canPreview = live ? !!sandbox : artifact.kind !== 'code';
  const [tab, setTab] = useState<'preview' | 'code' | 'changes'>(canPreview ? 'preview' : 'code');
  const [copied, setCopied] = useState(false);
  const shownTab = tab === 'preview' && !canPreview ? 'code' : tab === 'changes' && version < 2 ? (canPreview ? 'preview' : 'code') : tab;
  const diff = useMemo(
    () => (shownTab === 'changes' && version > 1 ? lineDiff(entry.versions[version - 2].artifact.code, artifact.code) : []),
    [shownTab, version, entry, artifact.code]
  );

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      // The host page has an opaque origin: recognize it by its window
      if (e.source !== frame.current?.contentWindow) return;
      if (e.data?.type === 'claudia-artifact-ready') {
        frame.current?.contentWindow?.postMessage({ type: 'claudia-artifact-render', kind: artifact.kind, code: artifact.code }, '*');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [artifact]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const tabClass = (on: boolean) =>
    `rounded px-2.5 py-1 text-sm ${on ? 'bg-background font-medium text-text-primary' : 'text-text-secondary hover:text-text-primary'}`;

  return (
    <div className="fixed inset-0 z-40 flex justify-end md:start-auto md:w-[min(48rem,55vw)]" role="dialog" aria-label={artifact.title} data-testid="artifact-panel">
      <div className="flex h-full w-full flex-col border-s border-border bg-surface shadow-xl">
        <div className="flex items-center gap-2 border-b border-border px-3 py-2">
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium">{artifact.title}</div>
            <div className="text-xs text-text-secondary">
              {artifact.kind === 'code' ? artifact.language : t(`artifacts.kind.${artifact.kind}`)}
              {current.patched && <span> · {t('artifacts.edited')}</span>}
            </div>
          </div>
          {count > 1 && (
            <div className="flex items-center gap-1 text-xs text-text-secondary" data-testid="artifact-versions">
              <button className="rounded px-1.5 py-1 hover:text-text-primary disabled:opacity-40" disabled={version <= 1} onClick={() => onVersion(version - 1)} aria-label={t('artifacts.previous')}>
                ‹
              </button>
              <span>{t('artifacts.version', { n: version, count })}</span>
              <button className="rounded px-1.5 py-1 hover:text-text-primary disabled:opacity-40" disabled={version >= count} onClick={() => onVersion(version + 1)} aria-label={t('artifacts.next')}>
                ›
              </button>
            </div>
          )}
          <div className="flex gap-1 rounded bg-surface p-0.5">
            {canPreview && (
              <button className={tabClass(shownTab === 'preview')} onClick={() => setTab('preview')} aria-pressed={shownTab === 'preview'}>
                {t('artifacts.preview')}
              </button>
            )}
            <button className={tabClass(shownTab === 'code')} onClick={() => setTab('code')} aria-pressed={shownTab === 'code'}>
              {t('artifacts.code')}
            </button>
            {version > 1 && (
              <button className={tabClass(shownTab === 'changes')} onClick={() => setTab('changes')} aria-pressed={shownTab === 'changes'}>
                {t('artifacts.changes')}
              </button>
            )}
          </div>
          <button
            className="rounded px-2 py-1 text-sm text-text-secondary hover:text-text-primary"
            onClick={() => void copyText(artifact.code).then((ok) => setCopied(ok))}
          >
            {copied ? t('apiKeys.copied') : t('apiKeys.copy')}
          </button>
          <button
            className="rounded px-2 py-1 text-sm text-text-secondary hover:text-text-primary"
            onClick={() => saveBlob(new Blob([artifact.code], { type: 'text/plain' }), artifactFileName(artifact))}
          >
            {t('artifacts.download')}
          </button>
          <button className="rounded p-1.5 text-text-secondary hover:text-text-primary" aria-label={t('app.close')} onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
        <div className="min-h-0 flex-1">
          {shownTab === 'preview' && live && sandbox ? (
            <iframe
              ref={frame}
              key={`${artifact.kind}:${version}:${artifact.code.length}:${artifact.title}`}
              src={`${sandbox}/artifact.html`}
              sandbox="allow-scripts"
              title={artifact.title}
              className="h-full w-full bg-white"
              data-testid="artifact-frame"
            />
          ) : shownTab === 'preview' ? (
            <div className="prose-chat h-full overflow-auto bg-background p-4" data-testid="artifact-document">
              <MarkdownRenderer content={artifact.kind === 'mermaid' ? `\`\`\`mermaid\n${artifact.code}\n\`\`\`` : artifact.code} />
            </div>
          ) : shownTab === 'changes' ? (
            <pre className="h-full overflow-auto bg-background py-4 text-xs leading-relaxed" data-testid="artifact-diff">
              {diff.map((d, i) => (
                <div
                  key={i}
                  className={`px-4 ${d.op === '+' ? 'bg-green-500/15 text-green-700 dark:text-green-300' : d.op === '-' ? 'bg-red-500/15 text-red-700 dark:text-red-300' : ''}`}
                >
                  <span className="select-none pe-2 opacity-60">{d.op}</span>
                  {d.line}
                </div>
              ))}
            </pre>
          ) : (
            <pre className="h-full overflow-auto bg-background p-4 text-xs leading-relaxed">
              <code>{artifact.code}</code>
            </pre>
          )}
        </div>
        {!sandbox && live && <p className="border-t border-border px-3 py-2 text-xs text-text-secondary">{t('artifacts.noSandbox')}</p>}
      </div>
    </div>
  );
}
