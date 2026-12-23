import { describe, it, expect } from 'vitest';
import { isTextFile, parseSkillFrontmatter, readSkillPackage, skillIdFrom, skillManifest } from './skill-package';

const enc = (s: string) => new TextEncoder().encode(s);

describe('skill packages', () => {
  it('reads frontmatter with folded, literal and quoted values', () => {
    const { fields, body } = parseSkillFrontmatter('---\nname: pdf\ndescription: >\n  Fill PDF forms\n  and merge files.\nlicense: "MIT"\nnotes: |\n  a\n  b\n---\n\n# PDF\nUse pypdf.');
    expect(fields).toEqual({ name: 'pdf', description: 'Fill PDF forms and merge files.', license: 'MIT', notes: 'a\nb' });
    expect(body).toBe('# PDF\nUse pypdf.');
  });

  it('finds SKILL.md in a top folder and keeps the files under it, safely', () => {
    const pkg = readSkillPackage([
      { path: 'pdf/SKILL.md', data: enc('---\nname: PDF Tools\ndescription: Work with PDFs\n---\nSteps') },
      { path: 'pdf/scripts/fill.py', data: enc('print(1)') },
      { path: 'pdf/reference.md', data: enc('# Ref') },
      { path: 'pdf/', data: new Uint8Array() },
      { path: '__MACOSX/pdf/._SKILL.md', data: enc('x') },
      { path: 'other/readme.txt', data: enc('outside') },
      { path: 'pdf/../evil.txt', data: enc('no') },
    ]);
    expect(pkg).toMatchObject({ name: 'PDF Tools', description: 'Work with PDFs', body: 'Steps' });
    expect(pkg.files.map((f) => f.path)).toEqual(['reference.md', 'scripts/fill.py']);
    expect(skillIdFrom(pkg.name)).toBe('pdf-tools');
    expect(skillIdFrom('3D print')).toBe('skill-3d-print');
  });

  it('refuses packages without a usable SKILL.md', () => {
    expect(() => readSkillPackage([{ path: 'a.md', data: enc('x') }])).toThrow(/No SKILL.md/);
    expect(() => readSkillPackage([{ path: 'SKILL.md', data: enc('---\ndescription: d\n---\nbody') }])).toThrow(/no name/);
    expect(() => readSkillPackage([{ path: 'SKILL.md', data: enc('---\nname: n\n---\n') }])).toThrow(/no instructions/);
  });

  it('writes a manifest that reads back, and tells text from binary', () => {
    const md = skillManifest({ name: 'pdf', description: 'Fill forms: fast', body: 'Do it' });
    expect(parseSkillFrontmatter(md).fields).toEqual({ name: 'pdf', description: 'Fill forms: fast' });
    expect(isTextFile(enc('héllo\nworld'))).toBe(true);
    expect(isTextFile(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]))).toBe(false);
  });
});
