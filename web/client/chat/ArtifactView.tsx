/**
 * An artifact rendered: HTML, SVG and React on the sandbox origin
 * (sandbox/artifact.html) in a script-only sandboxed frame, so the code
 * can't reach the app, its cookies or the network; documents and diagrams
 * like a reply; anything else as code.
 */
import { useEffect, useRef } from 'react';
import type { Artifact } from '@/utils/artifacts';
import { MarkdownRenderer } from '@/components/chat/MarkdownRenderer';

export const LIVE_KINDS = new Set(['html', 'svg', 'react']);

/** Whether an artifact has a rendered view here (live kinds need a sandbox origin). */
export function hasPreview(artifact: Pick<Artifact, 'kind'>, sandbox: string | null): boolean {
  return LIVE_KINDS.has(artifact.kind) ? !!sandbox : artifact.kind !== 'code';
}

export function ArtifactView({ artifact, sandbox, frameKey }: { artifact: Artifact; sandbox: string | null; frameKey?: string }) {
  const frame = useRef<HTMLIFrameElement>(null);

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

  if (LIVE_KINDS.has(artifact.kind) && sandbox) {
    return (
      <iframe
        ref={frame}
        key={frameKey ?? `${artifact.kind}:${artifact.code.length}:${artifact.title}`}
        src={`${sandbox}/artifact.html`}
        sandbox="allow-scripts"
        title={artifact.title}
        className="h-full w-full bg-white"
        data-testid="artifact-frame"
      />
    );
  }
  if (artifact.kind === 'markdown' || artifact.kind === 'mermaid') {
    return (
      <div className="prose-chat h-full overflow-auto bg-background p-4" data-testid="artifact-document">
        <MarkdownRenderer content={artifact.kind === 'mermaid' ? `\`\`\`mermaid\n${artifact.code}\n\`\`\`` : artifact.code} />
      </div>
    );
  }
  return (
    <pre className="h-full overflow-auto bg-background p-4 text-xs leading-relaxed">
      <code>{artifact.code}</code>
    </pre>
  );
}
