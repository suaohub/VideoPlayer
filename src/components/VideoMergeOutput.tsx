import type { Video } from '../types';
import { planMergeOutput, type MergeCompression, type MergeSourceInfo, type MergeOutputSettings } from '../mergeOutput';

export function VideoMergeOutput({ videos, sources, value, onChange }: {
  videos: Video[]; sources: MergeSourceInfo[]; value: MergeOutputSettings; onChange: (value: MergeOutputSettings) => void;
}) {
  const update = (patch: Partial<MergeOutputSettings>) => onChange({ ...value, ...patch });
  const compression = value.compression ?? 'off';
  let plan: ReturnType<typeof planMergeOutput> | undefined, error = '';
  try { plan = planMergeOutput(sources, value); } catch (reason) { error = reason instanceof Error ? reason.message : String(reason); }
  const specs = new Map<string, number>();
  for (const source of sources) {
    const key = source.width + ' × ' + source.height + ' · ' + +source.fps.toFixed(3) + ' fps · ' + source.codec.toUpperCase()
      + ' · ' + (source.audioCodec?.toUpperCase() ?? '无音轨') + ' · ' + (source.hdr ? 'HDR' : 'SDR');
    specs.set(key, (specs.get(key) ?? 0) + 1);
  }
  return <div className="merge-output-settings">
    <div className={'merge-spec-check' + (plan?.copy ? ' is-compatible' : '')}>
      <strong>{plan?.copy ? '规格兼容 · 可以直接拼接' : plan?.compress ? '使用 HEVC 压缩合并'
        : (plan?.differences.join(' · ') || '统一输出规格') + ' · 需要转码'}</strong>
      {[...specs].map(([label, count]) => <small key={label}>{count} 个：{label}</small>)}
    </div>
    <label className="merge-field"><span>压缩方式</span><select aria-label="压缩方式" value={compression === 'off' ? 'off' : 'hevc'}
      onChange={event => update({ compression: event.target.value === 'hevc' ? 'balanced' : 'off' })}>
      <option value="off">默认 · 兼容时无损拼接</option>
      <option value="hevc">高画质压缩 · HEVC</option>
    </select></label>
    {compression !== 'off' && <>
      <label className="merge-field"><span>压缩质量</span><select aria-label="压缩质量" value={compression}
        onChange={event => update({ compression: event.target.value as MergeCompression })}>
        <option value="quality">优先画质</option><option value="balanced">均衡（推荐）</option><option value="smaller">优先体积</option>
      </select></label>
      <label className="merge-field"><span>编码器</span><select aria-label="编码器" value={value.compressionEncoder ?? 'auto'}
        onChange={event => update({ compressionEncoder: event.target.value === 'cpu' ? 'cpu' : 'auto' })}>
        <option value="auto">自动 · 显卡优先</option><option value="cpu">CPU · 慢速高画质</option>
      </select></label>
      <small>{value.compressionEncoder === 'cpu' ? 'CPU 编码耗时较长。' : '显卡编码不可用时会切换到 CPU。'}成品体积取决于素材，播放设备需支持 HEVC。</small>
    </>}
    <label className="merge-field"><span>输出规格</span><select aria-label="输出规格" value={value.mode} onChange={event => {
      const mode = event.target.value as MergeOutputSettings['mode'];
      update({ mode, ...(mode === 'follow' ? { referencePath: value.referencePath ?? videos[0]?.path } : {}),
        ...(mode === 'custom' ? { width: value.width ?? 1920, height: value.height ?? 1080, fps: value.fps ?? 30 } : {}) });
    }}>
      <option value="auto">自动推荐{plan ? ' · ' + plan.recommended.width + ' × ' + plan.recommended.height + ' / ' + +plan.recommended.fps.toFixed(3) + ' fps' : ''}</option>
      <option value="follow">跟随某个片段</option><option value="custom">自定义规格</option>
    </select></label>
    {value.mode === 'follow' && <label className="merge-field"><span>跟随哪个片段</span><select aria-label="跟随哪个片段" value={value.referencePath ?? ''} onChange={event => update({ referencePath: event.target.value })}>
      <option value="" disabled>选择片段</option>{videos.map(video => <option value={video.path} key={video.id}>{video.name}</option>)}
    </select></label>}
    {value.mode === 'custom' && <div className="merge-spec-grid">
      <label className="merge-field"><span>分辨率 / 画幅</span><select aria-label="自定义分辨率" value={value.width + 'x' + value.height} onChange={event => {
        const [width, height] = event.target.value.split('x').map(Number); update({ width, height });
      }}><option value="1280x720">1280 × 720 · 横屏</option><option value="1920x1080">1920 × 1080 · 横屏</option>
        <option value="3840x2160">3840 × 2160 · 横屏</option><option value="1080x1920">1080 × 1920 · 竖屏</option></select></label>
      <label className="merge-field"><span>帧率</span><select aria-label="自定义帧率" value={value.fps} onChange={event => update({ fps: Number(event.target.value) })}>
        {[24, 25, 30, 50, 60].map(rate => <option key={rate} value={rate}>{rate} fps</option>)}</select></label>
    </div>}
    <label className="merge-field"><span>画面适配</span><select aria-label="画面适配" value={value.fit} onChange={event => update({ fit: event.target.value as MergeOutputSettings['fit'] })}>
      <option value="contain">完整显示 · 补黑边</option><option value="cover">铺满画幅 · 居中裁切</option></select></label>
    {plan && <div className="merge-spec-result" role="status"><strong>{plan.target.width} × {plan.target.height} · {+plan.target.fps.toFixed(3)} fps</strong>
      <small>{plan.copy ? '保留原编码与音轨，画质不变。' : 'MP4 · ' + plan.codecLabel + ' · SDR · 有声片段保留声音，缺失处补静音。'}</small>
      {value.mode === 'auto' && <small>按素材数量选择主流规格；数量相同时优先较低规格。</small>}
      {plan.changes.some(change => change.messages.length) && <small>{plan.changes.filter(change => change.messages.length).length} 个片段需要调整编码、画面规格或音轨。</small>}
    </div>}
    {plan && !plan.copy && <details className="merge-conversion-details"><summary>查看每个片段如何处理</summary><ol>
      {plan.changes.map(change => <li key={change.path}>
        <strong>{videos.find(video => video.path === change.path)?.name ?? change.path.replace(/^.*[\\/]/, '')}</strong>
        <span>{change.messages.join('；') || '画面规格不变，统一重新编码'}</span>
      </li>)}
    </ol></details>}
    {plan?.hasHdr && <label className="merge-hdr-confirm"><input type="checkbox" checked={value.toneMapHdr} onChange={event => update({ toneMapHdr: event.target.checked })} />
      我确认将 HDR 转为 SDR，亮度与色彩表现会变化。</label>}
    {error && <p className="merge-view-error" role="alert">{error}</p>}
  </div>;
}
