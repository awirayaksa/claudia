/**
 * Progressive disclosure of skills: the system prompt lists each skill's
 * name and description; the model loads the instructions with load_skill
 * when a task matches, and reads the skill's files with read_skill_file.
 */
import type { AutoSkill, SkillService } from './service';
import type { ToolCall } from '../../../../src/types/message.types';

export const SKILL_TOOL_NAMES = new Set(['load_skill', 'read_skill_file']);

export const SKILL_TOOLS = [
  {
    type: 'function' as const,
    function: {
      name: 'load_skill',
      description: "Load a skill's full instructions (and the list of its files) before doing a task it covers. Skills are listed in the system prompt.",
      parameters: {
        type: 'object',
        properties: { name: { type: 'string', description: 'The skill id, as listed (e.g. "pdf").' } },
        required: ['name'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'read_skill_file',
      description: 'Read a file of a loaded skill (a reference, a template, a script) by its path in the skill.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'The skill id.' },
          path: { type: 'string', description: 'The file path as listed by load_skill, e.g. "reference/forms.md".' },
        },
        required: ['name', 'path'],
      },
    },
  },
];

/** The system prompt that lists the skills the model can load. */
export function skillsPrompt(skills: AutoSkill[]): string {
  return [
    '## Skills',
    'These skills hold instructions for particular tasks. When the request matches one, call load_skill with its id first and follow what it says; don\'t load skills that don\'t apply. The user can also run one with /id.',
    ...skills.map((s) => `- ${s.id}: ${s.description.replace(/\s+/g, ' ').slice(0, 400)}`),
  ].join('\n');
}

export async function runSkillTool(skills: SkillService, userId: string, call: ToolCall): Promise<{ content: string; isError: boolean }> {
  let args: { name?: unknown; path?: unknown };
  try {
    args = JSON.parse(call.function.arguments || '{}');
  } catch {
    return { content: JSON.stringify({ error: 'The arguments are not valid JSON.' }), isError: true };
  }
  const name = typeof args.name === 'string' ? args.name.trim().replace(/^\//, '') : '';
  if (!name) return { content: JSON.stringify({ error: 'Give the skill id as "name".' }), isError: true };
  if (call.function.name === 'load_skill') {
    const content = await skills.loadForModel(userId, name);
    return { content, isError: content.startsWith('{"error"') };
  }
  const path = typeof args.path === 'string' ? args.path.trim() : '';
  if (!path) return { content: JSON.stringify({ error: 'Give the file "path".' }), isError: true };
  const content = await skills.readFileForModel(userId, name, path);
  return { content, isError: content.startsWith('{"error"') };
}
