/**
 * Publish an artifact's latest version to a link, copy the link, publish
 * the newest version again (same link), or unpublish it.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { copyText } from '@/utils/clipboard';
import { errorMessage, useArtifactItemQuery, usePublishArtifactMutation, useSessionQuery, useUnpublishArtifactMutation } from '../api/rtk-api';

export const publishedUrl = (token: string) => `${window.location.origin}/a/${token}`;

export function PublishArtifact({ chatId, artifactKey }: { chatId: string; artifactKey: string }) {
  const { t } = useTranslation();
  const { data: session } = useSessionQuery();
  const mode = session?.features?.artifactPublishing;
  const { data } = useArtifactItemQuery({ chatId, key: artifactKey }, { skip: !mode });
  const [publish, publishing] = usePublishArtifactMutation();
  const [unpublish, unpublishing] = useUnpublishArtifactMutation();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  if (!mode || !session?.permissions?.['chat.share']) return null;
  const token = data?.artifact.token ?? null;
  const error = publishing.error ?? unpublishing.error;

  return (
    <div className="relative">
      <button
        className={`rounded px-2 py-1 text-sm hover:text-text-primary ${token ? 'text-accent' : 'text-text-secondary'}`}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        data-testid="artifact-publish"
      >
        {token ? t('artifacts.published') : t('artifacts.publish')}
      </button>
      {open && (
        <div className="absolute end-0 top-full z-10 mt-1 w-80 rounded-lg border border-border bg-surface p-3 text-sm shadow-lg" role="dialog" aria-label={t('artifacts.publish')}>
          <p className="mb-2 text-xs text-text-secondary">{mode === 'public' ? t('artifacts.publishPublic') : t('artifacts.publishOrg')}</p>
          {token ? (
            <>
              <div className="mb-2 flex gap-1">
                <input readOnly value={publishedUrl(token)} className="min-w-0 flex-1 rounded border border-border bg-background px-2 py-1 text-xs" aria-label={t('artifacts.link')} data-testid="artifact-link" />
                <button
                  className="rounded border border-border px-2 text-xs hover:border-accent"
                  onClick={async () => {
                    if (await copyText(publishedUrl(token))) {
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                    }
                  }}
                >
                  {copied ? t('apiKeys.copied') : t('apiKeys.copy')}
                </button>
              </div>
              <div className="flex justify-between">
                <button className="text-xs text-accent hover:underline disabled:opacity-50" disabled={publishing.isLoading} onClick={() => void publish({ chatId, key: artifactKey })}>
                  {t('artifacts.republish')}
                </button>
                <button className="text-xs text-error hover:underline disabled:opacity-50" disabled={unpublishing.isLoading} onClick={() => void unpublish(token)}>
                  {t('artifacts.unpublish')}
                </button>
              </div>
            </>
          ) : (
            <button
              className="w-full rounded bg-accent px-3 py-1.5 text-sm text-white hover:opacity-90 disabled:opacity-50"
              disabled={publishing.isLoading}
              onClick={() => void publish({ chatId, key: artifactKey })}
            >
              {t('artifacts.publishLatest')}
            </button>
          )}
          {error && <p className="mt-2 text-xs text-error">{errorMessage(error)}</p>}
        </div>
      )}
    </div>
  );
}
