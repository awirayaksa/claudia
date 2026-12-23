/**
 * /a/:token — a published artifact, for whoever the admin's setting allows
 * (anyone with the link, or signed-in users). It renders in the sandbox
 * like in a chat; Remix copies it into a new chat of the signed-in viewer.
 */
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { errorMessage, usePublicConfigQuery, usePublishedArtifactQuery, useRemixArtifactMutation, useSessionQuery } from '../api/rtk-api';
import { FullPageMessage } from '../components/FullPageMessage';
import { ArtifactView, hasPreview } from '../chat/ArtifactView';

export function PublishedArtifactPage() {
  const { t } = useTranslation();
  const { token } = useParams();
  const navigate = useNavigate();
  const { data, isLoading, error } = usePublishedArtifactQuery(token!, { skip: !token });
  const { data: config } = usePublicConfigQuery();
  const { data: session } = useSessionQuery();
  const [remix, remixing] = useRemixArtifactMutation();
  const [tab, setTab] = useState<'preview' | 'code'>('preview');
  const artifact = data?.artifact;
  const sandbox = config?.sandboxOrigin ?? null;
  const signedIn = !!session?.user && session.user.role !== 'pending';

  useEffect(() => {
    if (artifact) document.title = `${artifact.title} · ${t('app.name')}`;
  }, [artifact, t]);

  if (isLoading) return <FullPageMessage>{t('app.loading')}</FullPageMessage>;
  if (error || !artifact) {
    return (
      <FullPageMessage>
        <p className="mb-3">{t('artifacts.notFound')}</p>
        <Link className="text-accent hover:underline" to="/">
          {t('share.openApp')}
        </Link>
      </FullPageMessage>
    );
  }
  const previewable = hasPreview(artifact, sandbox);
  const shown = previewable ? tab : 'code';

  return (
    <div className="flex h-[100dvh] flex-col bg-background text-text-primary">
      <header className="border-b border-border">
        <div className="flex items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-lg font-semibold" data-testid="published-title">
              {artifact.title}
            </h1>
            <p className="text-xs text-text-secondary">{t('artifacts.byline', { name: artifact.author, date: new Date(artifact.updatedAt).toLocaleString() })}</p>
          </div>
          {previewable && (
            <div className="flex gap-1 rounded bg-surface p-0.5 text-sm">
              {(['preview', 'code'] as const).map((k) => (
                <button
                  key={k}
                  className={`rounded px-2.5 py-1 ${shown === k ? 'bg-background font-medium' : 'text-text-secondary hover:text-text-primary'}`}
                  onClick={() => setTab(k)}
                  aria-pressed={shown === k}
                >
                  {t(`artifacts.${k}`)}
                </button>
              ))}
            </div>
          )}
          {signedIn ? (
            <button
              className="shrink-0 rounded bg-accent px-3 py-1.5 text-sm text-white hover:opacity-90 disabled:opacity-50"
              disabled={remixing.isLoading}
              onClick={async () => {
                const res = await remix(artifact.token);
                if ('data' in res && res.data) navigate(`/c/${res.data.chatId}`);
              }}
              data-testid="remix"
            >
              {t('artifacts.remix')}
            </button>
          ) : (
            <Link to="/" className="shrink-0 rounded border border-border px-3 py-1.5 text-sm hover:border-accent">
              {t('artifacts.signInToRemix')}
            </Link>
          )}
        </div>
        {remixing.error && <p className="px-4 pb-2 text-xs text-error">{errorMessage(remixing.error)}</p>}
      </header>
      <main className="min-h-0 flex-1" data-testid="published-artifact">
        {shown === 'preview' ? (
          <ArtifactView artifact={artifact} sandbox={sandbox} />
        ) : (
          <pre className="h-full overflow-auto bg-background p-4 text-xs leading-relaxed">
            <code>{artifact.code}</code>
          </pre>
        )}
      </main>
    </div>
  );
}
