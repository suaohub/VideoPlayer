import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Cpu, RefreshCw } from 'lucide-react';
import { api } from '../api';
import type { MediaToolInfo, MediaToolchainStatus } from '../types';

const TOOL_LABELS: Record<MediaToolInfo['name'], { title: string; role: string }> = {
  mpv: { title: 'mpv 播放引擎', role: '视频与音频原生解码播放' },
  ffmpeg: { title: 'FFmpeg 处理引擎', role: '缩略图、压缩、合并、片头片尾裁剪与查重' },
  ffprobe: { title: 'ffprobe 探测引擎', role: '分辨率、时长与音视频编码规格识别' },
};

function sourceBadge(source: MediaToolInfo['source']): { text: string; tone: string } {
  switch (source) {
    case 'bundled': return { text: '应用内置', tone: 'bundled' };
    case 'env': return { text: '环境变量指定', tone: 'env' };
    case 'system': return { text: '系统环境', tone: 'system' };
    case 'missing': return { text: '未检测到', tone: 'missing' };
  }
}

export function MediaToolchainCard() {
  const [status, setStatus] = useState<MediaToolchainStatus | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const next = await api.getMediaToolchainStatus();
      setStatus(next);
    } catch {
      /* ignore probe errors */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const missingCount = status ? status.tools.filter((t) => !t.available).length : 0;

  return (
    <section className="health-section" id="health-media-toolchain">
      <div className="health-log-card health-toolchain-card">
        <div className="health-log-header">
          <div>
            <h2>核心媒体工具链</h2>
            <span className="health-section-note">
              {loading && !status
                ? '正在检测 mpv / FFmpeg / ffprobe 运行状态…'
                : status?.allBundled
                  ? '全部依赖均由 MediaNest 内置提供，换机零配置开箱即用'
                  : missingCount > 0
                    ? `检测到 ${missingCount} 项核心工具缺失，部分播放或转码功能将不可用`
                    : '所有核心工具均已就绪（支持环境变量 MPV_BIN / FFMPEG_BIN / FFPROBE_BIN 优先覆盖）'}
            </span>
          </div>
          <div className="health-log-actions">
            <button
              type="button"
              className="health-backup-btn"
              disabled={loading}
              onClick={() => { void refresh(); }}
            >
              <RefreshCw size={13} className={loading ? 'spin' : undefined} />
              <span>重新检测</span>
            </button>
          </div>
        </div>

        {status && (
          <div className="health-toolchain-list">
            {status.tools.map((tool) => {
              const meta = TOOL_LABELS[tool.name];
              const badge = sourceBadge(tool.source);
              return (
                <div key={tool.name} className={`health-toolchain-row${tool.available ? '' : ' is-missing'}`}>
                  <div className="health-toolchain-icon" aria-hidden="true">
                    {tool.available ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
                  </div>
                  <div className="health-toolchain-meta">
                    <div className="health-toolchain-title">
                      <strong>{meta.title}</strong>
                      <span className={`health-toolchain-badge is-${badge.tone}`}>{badge.text}</span>
                      {tool.version && <small className="health-toolchain-ver">{tool.version}</small>}
                    </div>
                    <span className="health-toolchain-role">{meta.role}</span>
                    <code className="health-toolchain-path" title={tool.path}>
                      <Cpu size={11} />
                      <span>{tool.path}</span>
                    </code>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
