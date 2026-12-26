import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  Globe,
  Keyboard,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Undo2,
  X,
} from 'lucide-react';
import { api } from '../api';
import {
  APP_SHORTCUT_REFERENCES,
  DEFAULT_SHORTCUTS,
  formatShortcutParts,
  keyboardEventToShortcut,
  normalizeShortcut,
  SHORTCUT_ACTIONS,
  validateShortcuts,
  type ShortcutCheck,
  type ShortcutId,
  type ShortcutMap,
} from '../shortcuts';

type StatusTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export function ShortcutSettings() {
  const [savedBindings, setSavedBindings] = useState<ShortcutMap>({ ...DEFAULT_SHORTCUTS });
  const [bindings, setBindings] = useState<ShortcutMap>({ ...DEFAULT_SHORTCUTS });
  const [check, setCheck] = useState<ShortcutCheck | null>(null);
  const [recordingId, setRecordingId] = useState<ShortcutId | null>(null);
  const [liveModifiers, setLiveModifiers] = useState<string[]>([]);
  const [manualEditId, setManualEditId] = useState<ShortcutId | null>(null);
  const [manualDraft, setManualDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; tone: StatusTone }>({ text: '', tone: 'neutral' });
  const manualInputRef = useRef<HTMLInputElement>(null);

  const playerActions = useMemo(() => SHORTCUT_ACTIONS.filter((a) => a.scope === 'player'), []);
  const globalActions = useMemo(() => SHORTCUT_ACTIONS.filter((a) => a.scope === 'global'), []);

  const dirtyIds = useMemo(
    () => SHORTCUT_ACTIONS.filter((a) => bindings[a.id] !== savedBindings[a.id]).map((a) => a.id),
    [bindings, savedBindings],
  );
  const isDirty = dirtyIds.length > 0;
  const isAllDefault = useMemo(
    () => SHORTCUT_ACTIONS.every((a) => bindings[a.id] === DEFAULT_SHORTCUTS[a.id]),
    [bindings],
  );
  const issueCount = check?.issues.length ?? 0;

  useEffect(() => {
    let disposed = false;
    api.getPlayerShortcuts()
      .then((result) => {
        if (disposed) return;
        setSavedBindings(result.bindings);
        setBindings(result.bindings);
        setCheck(result);
        if (result.issues.length > 0) {
          setStatus({ text: `当前存在 ${result.issues.length} 处冲突或占用，请检查下方提示。`, tone: 'warning' });
        }
      })
      .catch((error) => {
        if (!disposed) setStatus({ text: `读取快捷键失败：${String(error)}`, tone: 'danger' });
      })
      .finally(() => {
        if (!disposed) setLoading(false);
      });
    return () => { disposed = true; };
  }, []);

  useEffect(() => {
    if (manualEditId) {
      manualInputRef.current?.focus();
      manualInputRef.current?.select();
    }
  }, [manualEditId]);

  const applyDraft = useCallback((next: ShortcutMap, feedback?: { text: string; tone: StatusTone }) => {
    const localCheck = validateShortcuts(next);
    setBindings(next);
    setCheck(localCheck);
    if (localCheck.issues.length > 0) {
      setStatus({ text: `发现 ${localCheck.issues.length} 处冲突或格式问题，请处理后再保存。`, tone: 'warning' });
    } else if (feedback) {
      setStatus(feedback);
    } else {
      setStatus({ text: '快捷键已修改，点击「保存并生效」即可应用。', tone: 'info' });
    }
  }, []);

  // 录键监听：捕获阶段拦截所有按键（含 Esc / Ctrl+K），防止误触设置窗关闭或命令面板
  useEffect(() => {
    if (!recordingId) {
      setLiveModifiers([]);
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat) return;

      const parsed = keyboardEventToShortcut(event);
      if (parsed.kind === 'cancel') {
        setRecordingId(null);
        setLiveModifiers([]);
        setStatus({ text: '已取消录入。', tone: 'neutral' });
        return;
      }
      if (parsed.kind === 'modifier-only') {
        setLiveModifiers(parsed.modifiers);
        return;
      }
      if (parsed.kind === 'unsupported') {
        setLiveModifiers([]);
        setStatus({ text: parsed.message, tone: 'warning' });
        return;
      }

      const next: ShortcutMap = { ...bindings, [recordingId]: parsed.shortcut };
      setRecordingId(null);
      setLiveModifiers([]);
      applyDraft(next, { text: `已录入 ${parsed.shortcut}，点击「保存并生效」即可应用。`, tone: 'info' });
    };

    const onKeyUp = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      const remaining = [
        event.ctrlKey ? 'Ctrl' : null,
        event.altKey ? 'Alt' : null,
        event.shiftKey ? 'Shift' : null,
      ].filter((m): m is string => Boolean(m));
      setLiveModifiers(remaining);
    };

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-shortcut-recorder-btn="true"]')) return;
      setRecordingId(null);
      setLiveModifiers([]);
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [recordingId, bindings, applyDraft]);

  const handleResolveConflict = (targetId: ShortcutId, conflictWithId: ShortcutId) => {
    const next: ShortcutMap = { ...bindings, [conflictWithId]: '' };
    const conflictLabel = SHORTCUT_ACTIONS.find((a) => a.id === conflictWithId)?.label ?? conflictWithId;
    const targetLabel = SHORTCUT_ACTIONS.find((a) => a.id === targetId)?.label ?? targetId;
    applyDraft(next, { text: `已将快捷键保留给「${targetLabel}」并清空「${conflictLabel}」。`, tone: 'info' });
  };

  const commitManualEdit = (actionId: ShortcutId) => {
    const normalized = normalizeShortcut(manualDraft);
    if (normalized === null) {
      setStatus({ text: '快捷键格式无效，例如：Ctrl+Shift+R、Alt+B、Space、Left。', tone: 'warning' });
      return;
    }
    setManualEditId(null);
    setManualDraft('');
    applyDraft({ ...bindings, [actionId]: normalized });
  };

  const handleCheckSystem = async () => {
    setRecordingId(null);
    setManualEditId(null);
    setBusy(true);
    try {
      const result = await api.checkPlayerShortcuts(bindings);
      setCheck(result);
      if (result.issues.length > 0) {
        setStatus({ text: `检测完成：发现 ${result.issues.length} 处冲突或系统占用。`, tone: 'warning' });
      } else {
        setStatus({
          text: result.systemChecked
            ? '检测通过：无内部重复，全局壁纸快捷键也未被其他程序占用。'
            : '应用内检测通过（浏览器预览环境跳过系统全局热键检测）。',
          tone: 'success',
        });
      }
    } catch (error) {
      setStatus({ text: `检测失败：${String(error)}`, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async () => {
    setRecordingId(null);
    setManualEditId(null);
    setBusy(true);
    try {
      const result = await api.savePlayerShortcuts(bindings);
      setCheck(result);
      if (result.issues.length > 0) {
        setStatus({ text: '存在冲突或系统占用，请先修改标红项后再保存。', tone: 'warning' });
        return;
      }
      if (!result.success) {
        setStatus({ text: `保存失败：${'error' in result && result.error ? String(result.error) : '未知错误'}`, tone: 'danger' });
        return;
      }
      setSavedBindings(result.bindings);
      setBindings(result.bindings);
      setStatus({
        text: result.appliedToPlayer
          ? '已保存并实时同步到正在播放的播放器。'
          : '快捷键已保存，将在下次播放视频时自动生效。',
        tone: 'success',
      });
    } catch (error) {
      setStatus({ text: `保存失败：${String(error)}`, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  const renderActionRow = (action: typeof SHORTCUT_ACTIONS[number]) => {
    const value = bindings[action.id];
    const isRecording = recordingId === action.id;
    const isEditingManual = manualEditId === action.id;
    const isRowDirty = value !== savedBindings[action.id];
    const isRowCustom = value !== DEFAULT_SHORTCUTS[action.id];
    const rowIssues = check?.issues.filter((issue) => issue.id === action.id) ?? [];
    const keyParts = formatShortcutParts(value);

    return (
      <div
        className={`shortcut-row${rowIssues.length > 0 ? ' has-issue' : ''}${isRowDirty ? ' is-dirty' : ''}`}
        key={action.id}
      >
        <div className="shortcut-row-info">
          <div className="shortcut-row-title">
            <h4>{action.label}</h4>
            {isRowDirty && <span className="shortcut-dirty-dot" title="尚未保存">未保存</span>}
          </div>
          <p>{action.description}</p>
          {rowIssues.map((issue, idx) => (
            <div className="shortcut-issue-line" role="alert" key={idx}>
              <AlertTriangle size={12} />
              <span>{issue.message}</span>
              {issue.conflictWith && (
                <button
                  type="button"
                  className="shortcut-resolve-btn"
                  onClick={() => handleResolveConflict(action.id, issue.conflictWith!)}
                >
                  移给当前项
                </button>
              )}
            </div>
          ))}
        </div>

        <div className="shortcut-row-controls">
          {isEditingManual ? (
            <form
              className="shortcut-inline-edit"
              onSubmit={(event) => {
                event.preventDefault();
                commitManualEdit(action.id);
              }}
            >
              <input
                ref={manualInputRef}
                value={manualDraft}
                onChange={(event) => setManualDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.stopPropagation();
                    setManualEditId(null);
                    setManualDraft('');
                  }
                }}
                placeholder="如 Ctrl+Shift+R"
                aria-label={`手动输入${action.label}快捷键`}
                disabled={busy || loading}
              />
              <button type="submit" className="shortcut-mini-icon is-ok" title="确认输入" aria-label="确认输入">
                <Check size={13} />
              </button>
              <button
                type="button"
                className="shortcut-mini-icon"
                onClick={() => { setManualEditId(null); setManualDraft(''); }}
                title="取消输入"
                aria-label="取消输入"
              >
                <X size={13} />
              </button>
            </form>
          ) : (
            <button
              type="button"
              data-shortcut-recorder-btn="true"
              className={`shortcut-keycap-btn${isRecording ? ' is-recording' : ''}${!value ? ' is-empty' : ''}`}
              disabled={busy || loading}
              aria-label={`修改${action.label}快捷键`}
              title={isRecording ? '请直接按下组合键，按 Esc 取消' : '点击后按下新组合键'}
              onClick={() => {
                setManualEditId(null);
                if (isRecording) {
                  setRecordingId(null);
                  setLiveModifiers([]);
                } else {
                  setRecordingId(action.id);
                  setLiveModifiers([]);
                  setStatus({ text: `正在为「${action.label}」录键：请按下组合键，按 Esc 取消。`, tone: 'info' });
                }
              }}
            >
              {isRecording ? (
                <span className="shortcut-recording-prompt">
                  {liveModifiers.length > 0 ? `${liveModifiers.join(' + ')} + …` : '请按键…'}
                </span>
              ) : keyParts.length > 0 ? (
                <span className="shortcut-keycap-group">
                  {keyParts.map((part, idx) => (
                    <span key={`${part}-${idx}`} className="shortcut-keycap-wrap">
                      {idx > 0 && <i className="shortcut-keycap-plus">+</i>}
                      <kbd>{part}</kbd>
                    </span>
                  ))}
                </span>
              ) : (
                <span className="shortcut-empty-label">未绑定</span>
              )}
            </button>
          )}

          <div className="shortcut-row-tools">
            <button
              type="button"
              className="shortcut-mini-icon"
              disabled={busy || loading}
              title="手动键入快捷键（不区分大小写）"
              aria-label={`手动编辑${action.label}快捷键`}
              onClick={() => {
                setRecordingId(null);
                setManualEditId(action.id);
                setManualDraft(value);
              }}
            >
              <Pencil size={13} />
            </button>
            <button
              type="button"
              className="shortcut-mini-icon"
              disabled={busy || loading || !isRowCustom}
              title={`恢复默认（${DEFAULT_SHORTCUTS[action.id]}）`}
              aria-label={`恢复${action.label}默认快捷键`}
              onClick={() => {
                setRecordingId(null);
                setManualEditId(null);
                applyDraft({ ...bindings, [action.id]: DEFAULT_SHORTCUTS[action.id] });
              }}
            >
              <RotateCcw size={13} />
            </button>
            <button
              type="button"
              className="shortcut-mini-icon is-danger"
              disabled={busy || loading || !value}
              title="清空并禁用此快捷键"
              aria-label={`禁用${action.label}快捷键`}
              onClick={() => {
                setRecordingId(null);
                setManualEditId(null);
                applyDraft({ ...bindings, [action.id]: '' });
              }}
            >
              <Ban size={13} />
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <section
      className="settings-panel-shortcuts preferences-panel"
      data-shortcut-recording={recordingId ? 'true' : 'false'}
    >
      <div className="preferences-heading">
        <div className="preferences-heading-icon"><Keyboard size={21} /></div>
        <div className="preferences-heading-copy">
          <h3>快捷键</h3>
          <p>点击键帽即可直接录键（支持实时冲突检测与一键解决），保存后立即生效。</p>
        </div>
      </div>

      <div className="shortcut-group">
        <div className="shortcut-group-head">
          <Play size={13} />
          <strong>播放器窗口快捷键</strong>
          <span>仅在 mpv 播放窗口获得焦点时生效，不占用系统全局热键</span>
        </div>
        <div className="preferences-card">
          {playerActions.map(renderActionRow)}
        </div>
      </div>

      <div className="shortcut-group">
        <div className="shortcut-group-head">
          <Globe size={13} />
          <strong>全局快捷热键</strong>
          <span>视频播放期间全局生效，保存时自动检测操作系统热键占用</span>
        </div>
        <div className="preferences-card">
          {globalActions.map(renderActionRow)}
        </div>
      </div>

      <div className="shortcut-footer-bar">
        <div className={`shortcut-status is-${status.tone}`} role="status">
          {status.tone === 'success' && <CheckCircle2 size={14} />}
          {status.tone === 'warning' && <AlertTriangle size={14} />}
          <span>
            {loading
              ? '正在读取快捷键配置…'
              : status.text || (isDirty ? `有 ${dirtyIds.length} 项更改尚未保存` : '所有快捷键已与当前生效配置同步')}
          </span>
        </div>
        <div className="shortcut-actions">
          {isDirty && (
            <button
              type="button"
              className="preferences-button"
              disabled={busy || loading}
              onClick={() => {
                setRecordingId(null);
                setManualEditId(null);
                setBindings(savedBindings);
                setCheck(validateShortcuts(savedBindings));
                setStatus({ text: '已放弃未保存的更改。', tone: 'neutral' });
              }}
            >
              <Undo2 size={14} />
              <span>放弃更改</span>
            </button>
          )}
          <button
            type="button"
            className="preferences-button"
            disabled={busy || loading || isAllDefault}
            onClick={() => {
              setRecordingId(null);
              setManualEditId(null);
              applyDraft({ ...DEFAULT_SHORTCUTS }, { text: '已恢复全部默认快捷键，点击「保存并生效」即可应用。', tone: 'info' });
            }}
          >
            <RefreshCw size={14} />
            <span>全部恢复默认</span>
          </button>
          <button
            type="button"
            className="preferences-button"
            disabled={busy || loading}
            onClick={() => void handleCheckSystem()}
            title="检测全局热键是否被其他程序占用"
          >
            <ShieldCheck size={14} />
            <span>检测全局占用</span>
          </button>
          <button
            type="button"
            className="preferences-button is-primary"
            disabled={busy || loading || issueCount > 0 || !isDirty}
            onClick={() => void handleSave()}
          >
            {busy ? '保存中…' : '保存并生效'}
          </button>
        </div>
      </div>

      <details className="shortcut-reference-box">
        <summary>
          <span>内置快捷键一览（应用与阅读器只读参考）</span>
          <small>{APP_SHORTCUT_REFERENCES.length} 项</small>
        </summary>
        <div className="shortcut-reference-grid">
          {APP_SHORTCUT_REFERENCES.map((item, idx) => (
            <div className="shortcut-ref-item" key={idx}>
              <div className="shortcut-ref-meta">
                <span className="shortcut-ref-group">{item.group}</span>
                <strong>{item.label}</strong>
              </div>
              <kbd className="shortcut-ref-kbd">{item.keys}</kbd>
            </div>
          ))}
        </div>
      </details>
    </section>
  );
}
