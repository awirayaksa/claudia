import { useState, useCallback, useEffect, useRef } from 'react';
import { useAppSelector, useAppDispatch } from '../../store';
import { createSkill, updateSkill, deleteSkill, clearSkillError, setSelectedSkill } from '../../store/slices/skillSlice';
import type { Skill, SkillWritePayload } from '../../types/skill.types';
import { Button } from '../common/Button';
import { getPlatform } from '../../platform';
import { useT } from '../../i18n';

const VALID_ID_PATTERN = /^[a-z][a-z0-9-]*$/;

interface SkillFormState {
  id: string;
  name: string;
  description: string;
  body: string;
}

const emptyForm: SkillFormState = { id: '', name: '', description: '', body: '' };

function deriveId(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

interface SkillFormProps {
  initial?: SkillFormState;
  isNew: boolean;
  onSave: (payload: SkillWritePayload) => Promise<void>;
  onCancel: () => void;
  error: string | null;
}

function SkillForm({ initial = emptyForm, isNew, onSave, onCancel, error }: SkillFormProps) {
  const t = useT();
  const [form, setForm] = useState<SkillFormState>(initial);
  const [idManuallyEdited, setIdManuallyEdited] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const handleNameChange = (name: string) => {
    setForm((prev) => ({
      ...prev,
      name,
      id: idManuallyEdited ? prev.id : deriveId(name),
    }));
  };

  const handleIdChange = (id: string) => {
    setIdManuallyEdited(true);
    setForm((prev) => ({ ...prev, id }));
  };

  const validate = (): string | null => {
    if (!form.name.trim()) return t('skills.nameRequired', 'Name is required.');
    if (!form.id.trim()) return t('skills.idRequired', 'ID is required.');
    if (!VALID_ID_PATTERN.test(form.id))
      return t('skills.idInvalid', 'ID must start with a lowercase letter and contain only lowercase letters, digits, and hyphens.');
    if (!form.body.trim()) return t('skills.bodyRequired', 'Skill body is required.');
    return null;
  };

  const handleSubmit = async () => {
    const err = validate();
    if (err) { setValidationError(err); return; }
    setValidationError(null);
    setSaving(true);
    try {
      await onSave({ id: form.id, name: form.name, description: form.description, body: form.body });
    } finally {
      setSaving(false);
    }
  };

  const displayError = validationError || error;

  return (
    <div className="rounded-lg border border-border bg-background p-4 space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-medium text-text-secondary mb-1">{t('skills.name', 'Name')}</label>
          <input
            type="text"
            value={form.name}
            onChange={(e) => handleNameChange(e.target.value)}
            placeholder={t('skills.namePlaceholder', 'Code Review')}
            className="w-full rounded border border-border bg-surface px-2 py-1.5 text-sm text-text-primary focus:border-accent focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-text-secondary mb-1">
            {t('skills.id', 'ID')} <span className="text-text-secondary font-normal">{t('skills.idHint', '(slash command)')}</span>
          </label>
          <div className="flex items-center gap-1">
            <span className="text-text-secondary text-sm">/</span>
            <input
              type="text"
              value={form.id}
              onChange={(e) => handleIdChange(e.target.value)}
              placeholder="code-review"
              className="flex-1 rounded border border-border bg-surface px-2 py-1.5 font-mono text-sm text-text-primary focus:border-accent focus:outline-none"
            />
          </div>
        </div>
      </div>

      <div>
        <label className="block text-xs font-medium text-text-secondary mb-1">{t('skills.description', 'Description')}</label>
        <input
          type="text"
          value={form.description}
          onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
          placeholder={t('skills.descriptionPlaceholder', 'Short description shown in the autocomplete dropdown')}
          className="w-full rounded border border-border bg-surface px-2 py-1.5 text-sm text-text-primary focus:border-accent focus:outline-none"
        />
      </div>

      <div>
        <label className="block text-xs font-medium text-text-secondary mb-1">
          {t('skills.body', 'Skill body')}{' '}
          <span className="text-text-secondary font-normal">
            — {t('skills.bodyHintBefore', 'use')} <code className="bg-surface px-1 rounded">{'{{args}}'}</code>{' '}
            {t('skills.bodyHintAfter', 'where user args should be inserted')}
          </span>
        </label>
        <textarea
          value={form.body}
          onChange={(e) => setForm((p) => ({ ...p, body: e.target.value }))}
          placeholder={`${t('skills.bodyPlaceholder', 'Please review the following code:')}\n\n{{args}}`}
          rows={8}
          className="w-full resize-y rounded border border-border bg-surface px-2 py-1.5 font-mono text-sm text-text-primary focus:border-accent focus:outline-none"
        />
      </div>

      {displayError && (
        <p className="text-xs text-error">{displayError}</p>
      )}

      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel} disabled={saving}>
          {t('common.cancel', 'Cancel')}
        </Button>
        <Button onClick={handleSubmit} disabled={saving}>
          {saving ? t('common.saving', 'Saving…') : t('skills.save', 'Save Skill')}
        </Button>
      </div>
    </div>
  );
}

// ─── Main component ────────────────────────────────────────────────────────────

type EditMode =
  | { type: 'none' }
  | { type: 'new' }
  | { type: 'edit'; skill: Skill };

export function SkillSettings() {
  const t = useT();
  const dispatch = useAppDispatch();
  const { skills, error } = useAppSelector((state) => state.skills);

  const builtinSkills = skills.filter((s) => s.builtin);
  const sharedSkills = skills.filter((s) => !s.builtin && s.shared);
  const userSkills = skills.filter((s) => !s.builtin && !s.shared);
  const platformSkills = getPlatform().skills;
  const fileInput = useRef<HTMLInputElement>(null);
  const [canShare, setCanShare] = useState(false);
  const [shareImport, setShareImport] = useState(false);
  const [importState, setImportState] = useState<{ busy?: boolean; error?: string; replace?: File; done?: string } | null>(null);

  useEffect(() => {
    let live = true;
    void platformSkills.canShare?.().then((ok) => live && setCanShare(ok));
    return () => {
      live = false;
    };
  }, [platformSkills]);

  const importFile = async (file: File, replace = false) => {
    if (!platformSkills.importPackage) return;
    setImportState({ busy: true });
    const res = await platformSkills.importPackage(file, { replace, shared: canShare && shareImport });
    if (res.success && res.skill) setImportState({ done: res.skill.id });
    else if (res.code === 'skill_exists') setImportState({ error: res.error, replace: file });
    else setImportState({ error: res.error ?? t('skills.importFailed', "The skill couldn't be imported.") });
  };

  const skillActions = (skill: Skill, editable: boolean) => (
    <>
      {platformSkills.setAutoLoad && editable && (
        <label
          className="flex items-center gap-1 text-xs text-text-secondary"
          title={t('skills.autoLoadHelp', 'Claude loads this skill by itself when a task matches its description')}
        >
          <input
            type="checkbox"
            checked={skill.autoLoad !== false}
            onChange={(e) => void platformSkills.setAutoLoad!(skill.id, e.target.checked)}
            aria-label={t('skills.autoLoadFor', 'Load /{{id}} automatically', { id: skill.id })}
          />
          {t('skills.autoLoad', 'Auto')}
        </label>
      )}
      {platformSkills.exportUrl && (
        <a
          className="rounded px-2 py-0.5 text-xs text-text-secondary hover:text-text-primary hover:bg-background"
          href={platformSkills.exportUrl(skill.id)}
          download
        >
          {t('skills.export', 'Export')}
        </a>
      )}
    </>
  );

  const skillSummary = (skill: Skill) => (
    <span className="min-w-0 flex-1 text-sm text-text-primary">
      {skill.description || skill.name}
      {skill.files?.length ? (
        <span className="ms-2 text-xs text-text-secondary" title={skill.files.join('\n')}>
          {t('skills.fileCount', '{{count}} files', { count: skill.files.length })}
        </span>
      ) : null}
    </span>
  );

  const [editMode, setEditMode] = useState<EditMode>({ type: 'none' });
  const [viewingBuiltin, setViewingBuiltin] = useState<Skill | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);

  const handleCreate = useCallback(
    async (payload: SkillWritePayload) => {
      const result = await dispatch(createSkill(payload));
      if (createSkill.fulfilled.match(result)) {
        setEditMode({ type: 'none' });
      }
    },
    [dispatch]
  );

  const handleUpdate = useCallback(
    async (payload: SkillWritePayload) => {
      const result = await dispatch(updateSkill(payload));
      if (updateSkill.fulfilled.match(result)) {
        setEditMode({ type: 'none' });
        dispatch(setSelectedSkill(null));
      }
    },
    [dispatch]
  );

  const handleDelete = useCallback(
    async (id: string) => {
      await dispatch(deleteSkill(id));
      setDeleteConfirm(null);
    },
    [dispatch]
  );

  // Skills live in a folder on the desktop; on the web they're stored on the server
  const hasSkillsFolder = !!getPlatform().skills.openDir;
  const handleOpenDir = async () => {
    await getPlatform().skills.openDir?.();
  };

  return (
    <div className="space-y-6" style={{ padding: '22px 28px' }}>
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold text-text-primary">{t('skills.title', 'Skills')}</h3>
          <p className="mt-0.5 text-xs text-text-secondary">
            {t('skills.invokeBefore', 'Invoke skills with')} <code className="bg-surface px-1 rounded">/skill-name</code>{' '}
            {t('skills.invokeAfter', 'in the chat input')}
          </p>
        </div>
        {editMode.type === 'none' && (
          <div className="flex items-center gap-2">
            {platformSkills.importPackage && (
              <>
                <input
                  ref={fileInput}
                  type="file"
                  accept=".zip,.skill,.md"
                  className="hidden"
                  data-testid="skill-import-input"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) void importFile(file);
                  }}
                />
                <Button variant="secondary" onClick={() => fileInput.current?.click()} disabled={importState?.busy}>
                  {t('skills.import', 'Import')}
                </Button>
              </>
            )}
            <Button
              variant="secondary"
              onClick={() => {
                dispatch(clearSkillError());
                setEditMode({ type: 'new' });
              }}
            >
              + {t('skills.new', 'New Skill')}
            </Button>
          </div>
        )}
      </div>

      {platformSkills.importPackage && (
        <div className="space-y-1 text-xs text-text-secondary">
          <p>
            {t(
              'skills.importHelp',
              'Import a skill package: a .zip or .skill with a SKILL.md (name and description in its frontmatter, then the instructions) and any scripts/, references/ or assets/ files, or a single .md. Claude sees each skill’s description and loads the rest only when a task matches.'
            )}
          </p>
          {canShare && (
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={shareImport} onChange={(e) => setShareImport(e.target.checked)} />
              {t('skills.shareImport', 'Share imported skills with everyone')}
            </label>
          )}
          {importState?.done && (
            <p className="text-success" role="status">
              {t('skills.imported', 'Imported /{{id}}.', { id: importState.done })}
            </p>
          )}
          {importState?.error && (
            <p className="text-error" role="alert">
              {importState.error}{' '}
              {importState.replace && (
                <button className="underline" onClick={() => void importFile(importState.replace!, true)}>
                  {t('skills.replace', 'Replace it')}
                </button>
              )}
            </p>
          )}
        </div>
      )}

      {/* New skill form */}
      {editMode.type === 'new' && (
        <SkillForm
          isNew
          onSave={handleCreate}
          onCancel={() => setEditMode({ type: 'none' })}
          error={error}
        />
      )}

      {/* Built-in skills */}
      <div>
        <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-text-secondary">
          {t('skills.builtin', 'Built-in')}
        </h4>
        <div className="space-y-1">
          {builtinSkills.map((skill) => (
            <div key={skill.id}>
              <div
                className="flex items-center gap-3 rounded-lg border border-border bg-surface px-3 py-2"
              >
                <code className="w-32 shrink-0 font-mono text-xs text-accent">/{skill.id}</code>
                <span className="flex-1 text-sm text-text-primary">{skill.description || skill.name}</span>
                <button
                  className="text-xs text-text-secondary hover:text-text-primary"
                  onClick={() => setViewingBuiltin(viewingBuiltin?.id === skill.id ? null : skill)}
                >
                  {viewingBuiltin?.id === skill.id ? t('skills.hide', 'Hide') : t('skills.view', 'View')}
                </button>
              </div>
              {viewingBuiltin?.id === skill.id && (
                <div className="mx-1 rounded-b-lg border border-t-0 border-border bg-background px-3 py-2">
                  <pre className="whitespace-pre-wrap font-mono text-xs text-text-secondary">{skill.body}</pre>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {sharedSkills.length > 0 && (
        <div>
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-text-secondary">
            {t('skills.shared', 'Shared with everyone')}
          </h4>
          <div className="space-y-1">
            {sharedSkills.map((skill) => (
              <div key={`shared:${skill.id}`} className="flex items-center gap-3 rounded-lg border border-border bg-surface px-3 py-2">
                <code className="w-32 shrink-0 font-mono text-xs text-accent">/{skill.id}</code>
                {skillSummary(skill)}
                <div className="flex items-center gap-1">
                  {skillActions(skill, canShare && !userSkills.some((u) => u.id === skill.id))}
                  {canShare && !userSkills.some((u) => u.id === skill.id) && (
                    <button
                      className="rounded px-2 py-0.5 text-xs text-text-secondary hover:text-error hover:bg-background"
                      onClick={() => void handleDelete(skill.id)}
                    >
                      {t('common.delete', 'Delete')}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* User skills */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
            {t('skills.yours', 'Your Skills')}
          </h4>
          {hasSkillsFolder && (
            <button
              className="text-xs text-text-secondary hover:text-text-primary"
              onClick={handleOpenDir}
            >
              {t('skills.openFolder', 'Open Skills Folder')}
            </button>
          )}
        </div>

        {userSkills.length === 0 ? (
          <p className="text-xs text-text-secondary py-2">
            {hasSkillsFolder
              ? t('skills.noneWithFolder', 'No custom skills yet. Click "New Skill" to create one, or add .md files to the skills folder.')
              : t('skills.none', 'No custom skills yet. Click "New Skill" to create one.')}
          </p>
        ) : (
          <div className="space-y-1">
            {userSkills.map((skill) => (
              <div key={skill.id}>
                {editMode.type === 'edit' && editMode.skill.id === skill.id ? (
                  <SkillForm
                    initial={{ id: skill.id, name: skill.name, description: skill.description, body: skill.body }}
                    isNew={false}
                    onSave={handleUpdate}
                    onCancel={() => setEditMode({ type: 'none' })}
                    error={error}
                  />
                ) : (
                  <div className="flex items-center gap-3 rounded-lg border border-border bg-surface px-3 py-2">
                    <code className="w-32 shrink-0 font-mono text-xs text-accent">/{skill.id}</code>
                    {skillSummary(skill)}
                    <div className="flex items-center gap-1">
                      {skillActions(skill, true)}
                      <button
                        className="rounded px-2 py-0.5 text-xs text-text-secondary hover:text-text-primary hover:bg-background"
                        onClick={() => {
                          dispatch(clearSkillError());
                          setEditMode({ type: 'edit', skill });
                        }}
                      >
                        {t('common.edit', 'Edit')}
                      </button>
                      {deleteConfirm === skill.id ? (
                        <>
                          <button
                            className="rounded px-2 py-0.5 text-xs text-error hover:bg-background"
                            onClick={() => handleDelete(skill.id)}
                          >
                            {t('common.confirm', 'Confirm')}
                          </button>
                          <button
                            className="rounded px-2 py-0.5 text-xs text-text-secondary hover:bg-background"
                            onClick={() => setDeleteConfirm(null)}
                          >
                            {t('common.cancel', 'Cancel')}
                          </button>
                        </>
                      ) : (
                        <button
                          className="rounded px-2 py-0.5 text-xs text-text-secondary hover:text-error hover:bg-background"
                          onClick={() => setDeleteConfirm(skill.id)}
                        >
                          {t('common.delete', 'Delete')}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {error && editMode.type === 'none' && (
        <p className="text-xs text-error">{error}</p>
      )}
    </div>
  );
}
