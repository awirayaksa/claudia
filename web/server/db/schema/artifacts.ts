import { index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from './identity';
import { chats } from './chats';
import type { ArtifactKindName } from '../../../shared/artifacts';

/**
 * Published artifacts: a copy of an artifact's latest version when it was
 * published (publishing again refreshes it, keeping the link). Anyone the
 * admin's setting allows can open it by its token; deleting the row
 * unpublishes it.
 */
export const publishedArtifacts = pgTable(
  'published_artifacts',
  {
    id: uuid('id').primaryKey(),
    token: text('token').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    chatId: uuid('chat_id').references(() => chats.id, { onDelete: 'cascade' }),
    /** The artifact within the chat (see conversationArtifacts). */
    artifactKey: text('artifact_key').notNull(),
    kind: text('kind').$type<ArtifactKindName>().notNull(),
    language: text('language').notNull().default(''),
    title: text('title').notNull(),
    code: text('code').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('published_artifacts_token_idx').on(t.token),
    uniqueIndex('published_artifacts_chat_key_idx').on(t.chatId, t.artifactKey),
    index('published_artifacts_user_idx').on(t.userId),
  ]
);
