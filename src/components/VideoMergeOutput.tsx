import type { Video } from '../types';
import { planMergeOutput, type MergeCompression, type MergeSourceInfo, type MergeOutputSettings } from '../mergeOutput';
import { MergeDropdown } from './MergeDropdown';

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

    <div className="merge-field">
      <span>压缩方式</span>
      <MergeDropdown
        label="压缩方式"
        variant="field"
        value={compression === 'off' ? 'off' : 'hevc'}
        options={[
          { value: 'off', label: '默认 · 兼容时无损拼接' },
          { value: 'hevc', label: '高画质压缩 · HEVC' },
        ]}
        onChange={next => update({ compression: next === 'hevc' ? 'balanced' : 'off' })}
      />
    </div>

    {compression !== 'off' && <>
      <div className="merge-spec-grid">
        <div className="merge-field">
          <span>压缩质量</span>
          <MergeDropdown
            label="压缩质量"
            variant="field"
            value={compression}
            options={[
              { value: 'quality', label: '优先画质' },
              { value: 'balanced', label: '均衡（推荐）' },
              { value: 'smaller', label: '优先体积' },
            ]}
            onChange={next => update({ compression: next as MergeCompression })}
          />
        </div>
        <div className="merge-field">
          <span>编码器</span>
          <MergeDropdown
            label="编码器"
            variant="field"
            value={value.compressionEncoder ?? 'auto'}
            options={[
              { value: 'auto', label: '显卡优先' },
              { value: 'cpu', label: 'CPU 编码' },
            ]}
            onChange={next => update({ compressionEncoder: next === 'cpu' ? 'cpu' : 'auto' })}
          />
        </div>
      </div>
      <small>{value.compressionEncoder === 'cpu' ? 'CPU 编码耗时较长。' : '显卡编码不可用时会切换到 CPU。'}成品体积取决于素材，播放设备需支持 HEVC。</small>
    </>}

    <div className="merge-field">
      <span>输出规格</span>
      <MergeDropdown
        label="输出规格"
        variant="field"
        value={value.mode}
        options={[
          { value: 'auto', label: '自动推荐' + (plan ? ' · ' + plan.recommended.width + ' × ' + plan.recommended.height + ' / ' + +plan.recommended.fps.toFixed(3) + ' fps' : '') },
          { value: 'follow', label: '跟随某个片段' },
          { value: 'custom', label: '自定义规格' },
        ]}
        onChange={next => {
          const mode = next as MergeOutputSettings['mode'];
          update({
            mode,
            ...(mode === 'follow' ? { referencePath: value.referencePath ?? videos[0]?.path } : {}),
            ...(mode === 'custom' ? { width: value.width ?? 1920, height: value.height ?? 1080, fps: value.fps ?? 30 } : {}),
          });
        }}
      />
    </div>

    {value.mode === 'follow' && (
      <div className="merge-field">
        <span>跟随哪个片段</span>
        <MergeDropdown
          label="跟随哪个片段"
          variant="field"
          value={value.referencePath ?? ''}
          options={[
            { value: '', label: '选择片段', disabled: true },
            ...videos.map(video => ({ value: video.path, label: video.name })),
          ]}
          onChange={next => update({ referencePath: next })}
        />
      </div>
    )}

    {value.mode === 'custom' && (
      <div className="merge-spec-grid">
        <div className="merge-field">
          <span>分辨率 / 画幅</span>
          <MergeDropdown
            label="自定义分辨率"
            variant="field"
            value={value.width + 'x' + value.height}
            options={[
              { value: '1280x720', label: '1280 × 720 · 横屏' },
              { value: '1920x1080', label: '1920 × 1080 · 横屏' },
              { value: '3840x2160', label: '3840 × 2160 · 横屏' },
              { value: '1080x1920', label: '1080 × 1920 · 竖屏' },
            ]}
            onChange={next => {
              const [width, height] = next.split('x').map(Number);
              update({ width, height });
            }}
          />
        </div>
        <div className="merge-field">
          <span>帧率</span>
          <MergeDropdown
            label="自定义帧率"
            variant="field"
            value={String(value.fps)}
            options={[24, 25, 30, 50, 60].map(rate => ({ value: String(rate), label: `${rate} fps` }))}
            onChange={next => update({ fps: Number(next) })}
          />
        </div>
      </div>
    )}

    <div className="merge-field">
      <span>画面适配</span>
      <MergeDropdown
        label="画面适配"
        variant="field"
        value={value.fit}
        options={[
          { value: 'contain', label: '完整显示 · 补黑边' },
          { value: 'cover', label: '铺满画幅 · 居中裁切' },
        ]}
        onChange={next => update({ fit: next as MergeOutputSettings['fit'] })}
      />
    </div>

    {plan && <div className="merge-spec-result" role="status">
      <strong>{plan.target.width} × {plan.target.height} · {+plan.target.fps.toFixed(3)} fps</strong>
      <small>{plan.copy ? '保留原编码与音轨，画质不变。' : 'MP4 · ' + plan.codecLabel + ' · SDR · 有声片段保留声音，缺失处补静音。'}</small>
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
