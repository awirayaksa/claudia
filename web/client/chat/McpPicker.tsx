/**
 * "Add from MCP": the resources of the user's switched-on tool servers, to
 * attach, and their prompts, run with their arguments to fill the message
 * box (anything a prompt embeds is attached too).
 */
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '@/components/common/Modal';
import { Button } from '@/components/common/Button';
import type { Attachment } from '@/types/message.types';
import type { MCPPrompt } from '@/types/mcp.types';
import type { MessagePart } from '@/types/turn.types';
import { errorMessage, useMcpCatalogQuery, useMcpServersQuery, useReadMcpResourceMutation, useRunMcpPromptMutation } from '../api/rtk-api';

type FilePart = Extract<MessagePart, { type: 'file' }>;

const toAttachment = (f: FilePart): Attachment => ({
  id: f.fileId,
  type: f.mime.startsWith('image/') ? 'image' : 'file',
  name: f.name,
  size: f.size ?? 0,
  mimeType: f.mime,
});

export function McpButton({
  disabled,
  onAttach,
  onPrompt,
}: {
  disabled?: boolean;
  onAttach: (files: Attachment[]) => void;
  /** A prompt's text for the message box. */
  onPrompt: (text: string) => void;
}) {
  const { t } = useTranslation();
  const { data } = useMcpServersQuery();
  const [open, setOpen] = useState(false);
  const servers = (data?.servers ?? []).filter((s) => s.enabled && s.status === 'ready' && s.transport !== 'openapi');
  if (servers.length === 0) return null;
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen(true)}
        className="rounded p-1.5 text-text-secondary transition-colors hover:bg-surface hover:text-accent disabled:opacity-50"
        title={t('mcpPicker.open')}
        aria-label={t('mcpPicker.open')}
        data-testid="mcp-picker-button"
      >
        <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden>
          <path d="M9 7V3M15 7V3M7 7h10v4a5 5 0 0 1-10 0V7zM12 16v5" />
        </svg>
      </button>
      {open && (
        <McpPicker
          servers={servers.map((s) => ({ id: s.id, name: s.name }))}
          onClose={() => setOpen(false)}
          onAttach={(files) => {
            onAttach(files);
            setOpen(false);
          }}
          onPrompt={(text, files) => {
            onPrompt(text);
            if (files.length) onAttach(files);
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

function McpPicker({
  servers,
  onClose,
  onAttach,
  onPrompt,
}: {
  servers: Array<{ id: string; name: string }>;
  onClose: () => void;
  onAttach: (files: Attachment[]) => void;
  onPrompt: (text: string, files: Attachment[]) => void;
}) {
  const { t } = useTranslation();
  const [serverId, setServerId] = useState(servers[0].id);
  const [prompt, setPrompt] = useState<MCPPrompt | null>(null);
  const { data, isFetching, error } = useMcpCatalogQuery(serverId);
  const [read, readState] = useReadMcpResourceMutation();

  return (
    <Modal isOpen onClose={onClose} title={t('mcpPicker.title')} size="lg">
      {servers.length > 1 && (
        <div role="tablist" className="mb-3 flex flex-wrap gap-1">
          {servers.map((s) => (
            <button
              key={s.id}
              role="tab"
              aria-selected={s.id === serverId}
              onClick={() => {
                setServerId(s.id);
                setPrompt(null);
              }}
              className={`rounded border px-3 py-1 text-sm ${s.id === serverId ? 'border-accent text-accent' : 'border-border'}`}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}
      {prompt ? (
        <PromptForm serverId={serverId} prompt={prompt} onBack={() => setPrompt(null)} onDone={onPrompt} />
      ) : (
        <div className="space-y-4 text-sm" data-testid="mcp-catalog">
          {isFetching && <p className="text-text-secondary">{t('app.loading')}</p>}
          {error && <p className="text-error">{errorMessage(error)}</p>}
          {data && data.resources.length === 0 && data.prompts.length === 0 && <p className="text-text-secondary">{t('mcpPicker.nothing')}</p>}
          {data && data.resources.length > 0 && (
            <section>
              <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-text-secondary">{t('mcpPicker.resources')}</h3>
              <ul className="divide-y divide-border rounded border border-border">
                {data.resources.map((r) => (
                  <li key={r.uri}>
                    <button
                      className="flex w-full flex-col items-start px-3 py-2 text-start hover:bg-surface disabled:opacity-50"
                      disabled={readState.isLoading}
                      onClick={async () => {
                        const res = await read({ serverId, uri: r.uri, name: r.name });
                        if ('data' in res && res.data) onAttach(res.data.files.map(toAttachment));
                      }}
                    >
                      <span className="font-medium">{r.name}</span>
                      <span className="truncate text-xs text-text-secondary">{r.description || r.uri}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {readState.error && <p className="mt-1 text-error">{errorMessage(readState.error)}</p>}
            </section>
          )}
          {data && data.prompts.length > 0 && (
            <section>
              <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-text-secondary">{t('mcpPicker.prompts')}</h3>
              <ul className="divide-y divide-border rounded border border-border">
                {data.prompts.map((p) => (
                  <li key={p.name}>
                    <button className="flex w-full flex-col items-start px-3 py-2 text-start hover:bg-surface" onClick={() => setPrompt(p)}>
                      <span className="font-medium">/{p.name}</span>
                      {p.description && <span className="truncate text-xs text-text-secondary">{p.description}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </Modal>
  );
}

function PromptForm({
  serverId,
  prompt,
  onBack,
  onDone,
}: {
  serverId: string;
  prompt: MCPPrompt;
  onBack: () => void;
  onDone: (text: string, files: Attachment[]) => void;
}) {
  const { t } = useTranslation();
  const [values, setValues] = useState<Record<string, string>>({});
  const [run, state] = useRunMcpPromptMutation();
  const args = prompt.arguments ?? [];
  const missing = args.some((a) => a.required && !values[a.name]?.trim());

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const filled = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim()));
    const res = await run({ serverId, name: prompt.name, arguments: filled });
    if ('data' in res && res.data) onDone(res.data.text, res.data.files.map(toAttachment));
  };

  return (
    <form className="space-y-3 text-sm" onSubmit={submit} data-testid="mcp-prompt-form">
      <div>
        <div className="font-medium">/{prompt.name}</div>
        {prompt.description && <p className="text-text-secondary">{prompt.description}</p>}
      </div>
      {args.map((a) => (
        <label key={a.name} className="block">
          <span className="mb-1 block">
            {a.name}
            {a.required && <span className="text-error"> *</span>}
            {a.description && <span className="ms-2 text-xs text-text-secondary">{a.description}</span>}
          </span>
          <input
            className="w-full rounded border border-border bg-background px-2 py-1.5"
            value={values[a.name] ?? ''}
            onChange={(e) => setValues((v) => ({ ...v, [a.name]: e.target.value }))}
            required={a.required}
            aria-label={a.name}
          />
        </label>
      ))}
      {state.error && <p className="text-error">{errorMessage(state.error)}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={onBack}>
          {t('mcpPicker.back')}
        </Button>
        <Button type="submit" size="sm" disabled={missing || state.isLoading}>
          {t('mcpPicker.use')}
        </Button>
      </div>
    </form>
  );
}
