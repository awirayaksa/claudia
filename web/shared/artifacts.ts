import { z } from 'zod';

export const ARTIFACT_KINDS = ['html', 'svg', 'react', 'markdown', 'mermaid', 'code'] as const;
export type ArtifactKindName = (typeof ARTIFACT_KINDS)[number];

/** Who may open published artifacts (Admin → Settings): anyone with the link, signed-in users only, or publishing is off. */
export const ArtifactPublishMode = z.enum(['public', 'org', 'off']);
export type ArtifactPublishMode = z.infer<typeof ArtifactPublishMode>;

/** An artifact in the gallery: its latest version in a chat, and its link if published. */
export interface ArtifactSummary {
  chatId: string;
  chatTitle: string;
  /** Stable within the chat (the id given in the fence line, else kind + title). */
  key: string;
  kind: ArtifactKindName;
  language: string;
  title: string;
  versions: number;
  updatedAt: string;
  /** Set when published: the link token. */
  token: string | null;
}

export interface ArtifactDetail extends ArtifactSummary {
  code: string;
}

/** What a published artifact's link shows. */
export interface PublishedArtifactView {
  token: string;
  kind: ArtifactKindName;
  language: string;
  title: string;
  code: string;
  author: string;
  updatedAt: string;
}

export const PublishArtifactRequest = z.object({ chatId: z.uuid(), key: z.string().min(1).max(300) });
