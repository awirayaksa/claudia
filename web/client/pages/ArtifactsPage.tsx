/**
 * /artifacts — every artifact of the user's chats (latest versions):
 * search, filter by type, open one, go to its chat, publish or unpublish.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ARTIFACT_KINDS, type ArtifactSummary } from '@shared/artifacts';
import type { ArtifactEntry } from '@/utils/artifacts';
import { errorMessage, useArtifactItemQuery, useArtifactsQuery, useUnpublishArtifactMutation } from '../api/rtk-api';
import { ArtifactPanel } from '../chat/ArtifactPanel';
import { publishedUrl } from '../chat/PublishArtifact';

export function ArtifactsPage() {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const { data, isFetching, error } = useArtifactsQuery({ q: q.trim() || undefined, kind: kind || undefined });
  const [unpublish] = useUnpublishArtifactMutation();
  const [open, setOpen] = useState<ArtifactSummary | null>(null);
  const artifacts = data?.artifacts ?? [];

  return (
    <div className="mx-auto w-full max-w-4xl p-4" data-testid="artifacts-page">
      <h1 className="mb-3 text-xl font-semibold">{t('artifacts.title')}</h1>
      <div className="mb-4 flex flex-wrap gap-2">
        <input
          className="min-w-0 flex-1 rounded border border-border bg-background px-3 py-1.5 text-sm"
          placeholder={t('artifacts.search')}
          aria-label={t('artifacts.search')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select className="rounded border border-border bg-background px-2 py-1.5 text-sm" value={kind} onChange={(e) => setKind(e.target.value)} aria-label={t('artifacts.type')}>
          <option value="">{t('artifacts.allTypes')}</option>
          {ARTIFACT_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`artifacts.kind.${k}`)}
            </option>
          ))}
        </select>
      </div>
      {error && <p className="text-sm text-error">{errorMessage(error)}</p>}
      {!isFetching && artifacts.length === 0 && <p className="text-sm text-text-secondary">{q || kind ? t('artifacts.noMatch') : t('artifacts.empty')}</p>}
      <ul className="grid gap-2 sm:grid-cols-2">
        {artifacts.map((a) => (
          <li key={`${a.chatId}:${a.key}`} className="flex flex-col rounded-lg border border-border bg-surface p-3">
            <button className="text-start" onClick={() => setOpen(a)}>
              <div className="truncate font-medium">{a.title}</div>
              <div className="text-xs text-text-secondary">
                {a.kind === 'code' ? a.language : t(`artifacts.kind.${a.kind}`)}
                {a.versions > 1 && ` · ${t('artifacts.versionShort', { n: a.versions })}`} · {new Date(a.updatedAt).toLocaleDateString()}
              </div>
            </button>
            <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
              <Link to={`/c/${a.chatId}`} className="truncate text-text-secondary hover:text-accent">
                {t('artifacts.inChat', { title: a.chatTitle })}
              </Link>
              {a.token && (
                <>
                  <a href={publishedUrl(a.token)} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                    {t('artifacts.published')}
                  </a>
                  <button className="text-error hover:underline" onClick={() => void unpublish(a.token!)}>
                    {t('artifacts.unpublish')}
                  </button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
      {open && <GalleryPanel item={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** An artifact opened from the gallery: its latest version, with Publish. */
function GalleryPanel({ item, onClose }: { item: ArtifactSummary; onClose: () => void }) {
  const { data } = useArtifactItemQuery({ chatId: item.chatId, key: item.key });
  if (!data) return null;
  const a = data.artifact;
  const entry: ArtifactEntry = {
    key: a.key,
    versions: [{ artifact: { kind: a.kind, language: a.language, code: a.code, title: a.title }, messageId: '', patched: false }],
  };
  return <ArtifactPanel chatId={a.chatId} entry={entry} version={1} onVersion={() => {}} onClose={onClose} />;
}
