import { useEffect, useState } from 'react';
import { Keyboard, RefreshCw } from 'lucide-react';
import { api } from '../api';
import { DEFAULT_SHORTCUTS, SHORTCUT_ACTIONS, validateShortcuts, type ShortcutId, type ShortcutMap, type ShortcutCheck } from '../shortcuts';

export function ShortcutSettings() {
  const [bindings, setBindings] = useState<ShortcutMap>({ ...DEFAULT_SHORTCUTS });
  const [check, setCheck] = useState<ShortcutCheck | null>(null);
  const [recording, setRecording] = useState<ShortcutId | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    let disposed = false;
    api.getPlayerShortcuts().then(result => { if (!disposed) { setBindings(result.bindings); setCheck(result); } })
      .catch(error => { if (!disposed) setMessage('读取失败：' + String(error)); })
      .finally(() => { if (!disposed) setLoading(false); });
    return () => { disposed = true; };
  }, []);
  useEffect(() => {
    if (!recording) return;
    const capture = (event: KeyboardEvent) => {
      event.preventDefault(); event.stopImmediatePropagation();
      if (event.type === 'keyup' || event.repeat) return;
      if (event.key === 'Escape') { setRecording(null); return; }
      if (event.metaKey || event.isComposing) { setMessage('请使用 Ctrl、Alt、Shift 与字母、数字、方向键或功能键组合。'); return; }
      const key = /^Key[A-Z]$/.test(event.code) ? event.code.slice(3)
        : /^Digit[0-9]$/.test(event.code) ? event.code.slice(5)
        : ({ ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', ' ': 'Space' } as Record<string, string>)[event.key] ?? event.key;
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(key)) return;
      const next = { ...bindings, [recording]: [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', key].filter(Boolean).join('+') };
      setBindings(next); setCheck(validateShortcuts(next)); setMessage('快捷键已录入，请检测冲突并保存。'); setRecording(null);
    };
    window.addEventListener('keydown', capture, true);
    window.addEventListener('keyup', capture, true);
    return () => { window.removeEventListener('keydown', capture, true); window.removeEventListener('keyup', capture, true); };
  }, [recording, bindings]);
  const update = (next: ShortcutMap) => { setBindings(next); setCheck(validateShortcuts(next)); setMessage('有未保存的更改。'); };
  const run = async (save: boolean) => {
    setRecording(null); setBusy(true); setMessage('');
    try {
      const result = save ? await api.savePlayerShortcuts(bindings) : await api.checkPlayerShortcuts(bindings);
      setCheck(result);
      setMessage(result.issues.length ? '发现冲突，请修改后再保存。'
        : 'success' in result && !result.success ? '保存失败：' + ('error' in result ? String(result.error) : '未知错误')
        : save ? ('appliedToPlayer' in result && result.appliedToPlayer ? '已保存，播放器快捷键已更新。' : '已保存，下次播放时生效。')
        : result.systemChecked ? '未发现重复绑定或当前系统占用。' : '应用内检查通过；浏览器预览不支持系统占用检测。');
    } catch (error) { setMessage('操作失败：' + String(error)); } finally { setBusy(false); }
  };
  return <section className="settings-panel-shortcuts preferences-panel">
    <div className="preferences-heading"><div className="preferences-heading-icon"><Keyboard size={21} /></div><div className="preferences-heading-copy"><h3>快捷键</h3><p>点击组合键后按下新按键，检测冲突后保存。</p></div></div>
    <div className="preferences-card">{SHORTCUT_ACTIONS.map(action => {
      const issues = check?.issues.filter(issue => issue.id === action.id) ?? [];
      return <div className="shortcut-row" key={action.id}>
        <div className="preferences-copy"><h4>{action.label}</h4><p>{action.id === 'wallpaper' ? '视频播放期间注册为全局组合键' : '播放器获得焦点时生效'}</p>{issues.map((issue, index) => <p className="preferences-error" role="alert" key={index}>{issue.message}</p>)}</div>
        <button type="button" className={'preferences-button shortcut-key' + (recording === action.id ? ' is-recording' : '')} disabled={busy || loading} aria-label={'修改' + action.label + '快捷键'} onBlur={() => setRecording(null)} onClick={() => { setRecording(action.id); setMessage('按下新的组合键；Esc 取消录入。'); }}>{recording === action.id ? '请按键…' : bindings[action.id] || '未设置'}</button>
        <button type="button" className="preferences-button" disabled={busy || loading || !bindings[action.id]} aria-label={'禁用' + action.label + '快捷键'} onClick={() => update({ ...bindings, [action.id]: '' })}>禁用</button>
        <details className="shortcut-manual"><summary>手动输入</summary><input aria-label={'手动输入' + action.label + '快捷键'} value={bindings[action.id]} disabled={busy || loading} placeholder="Ctrl+Shift+R" onChange={event => update({ ...bindings, [action.id]: event.target.value })} /></details>
      </div>;
    })}</div>
    <div className="shortcut-actions"><button type="button" className="preferences-button" disabled={busy || loading} onClick={() => update({ ...DEFAULT_SHORTCUTS })}><RefreshCw size={14} />恢复默认</button><button type="button" className="preferences-button" disabled={busy || loading} onClick={() => void run(false)}>检测冲突</button><button type="button" className="preferences-button is-primary" disabled={busy || loading || !!check?.issues.length} onClick={() => void run(true)}>{busy ? '处理中…' : '保存快捷键'}</button></div>
    <p role="status" className="shortcut-status">{loading ? '正在读取快捷键…' : message}</p>
    <p className="preferences-footnote">Esc 始终可退出播放。系统占用检测针对组合键，其他程序之后注册快捷键可能改变检测结果。被系统拦截的组合键可能无法直接录入，请更换组合。</p>
  </section>;
}
