import { useEffect, useRef } from 'react';
import { AudioLines, ListMusic, LoaderCircle, MoreHorizontal, Pencil, Save, Sparkles, X } from 'lucide-react';
import type {
  AudioCaptionData,
  AudioCaptionFormat,
  AudioCaptionTask,
  AudioTranscriptionLanguage,
  AudioTranscriptionModel,
} from '../types';
import type { AudioCaptionLine } from '../audioCaptions';
import {
  audioCaptionTaskCounts,
  audioCaptionTaskLabels,
  audioCaptionTaskPercent,
  audioCaptionTaskSummary,
  isAudioCaptionTaskActive,
} from '../audioCaptionTasks';
import { formatTime } from './musicPlayerUtils';

interface MusicCaptionToolsProps {
  captionEditing: boolean;
  captionFormat: AudioCaptionFormat;
  captionData: AudioCaptionData | null;
  captionMenuOpen: boolean;
  captionSubmitting: boolean;
  captionTask: AudioCaptionTask | null;
  captionLinesCount: number;
  captionBatchCount: number;
  captionLanguage: AudioTranscriptionLanguage;
  transcriptionModel: AudioTranscriptionModel;
  transcribing: boolean;
  batchTranscribing: boolean;
  selectedCaptionText: string;
  captionModelLabel: string;
  onSetCaptionMenuOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  onSwitchFormat: (format: AudioCaptionFormat) => void;
  onCancelEdit: () => void;
  onSaveEdit: () => void;
  onSubmitTask: (mode: 'single' | 'batch') => void;
  onOpenEditor: () => void;
  onOpenCaptionWorkbench?: () => void;
  onMoveLyricsBesideAudio: () => void;
  onChangeLanguage: (language: AudioTranscriptionLanguage) => void;
  onChangeModel: (model: AudioTranscriptionModel) => void;
}

export function MusicCaptionTools({
  captionEditing,
  captionFormat,
  captionData,
  captionMenuOpen,
  captionSubmitting,
  captionTask,
  captionLinesCount,
  captionBatchCount,
  captionLanguage,
  transcriptionModel,
  transcribing,
  batchTranscribing,
  selectedCaptionText,
  captionModelLabel,
  onSetCaptionMenuOpen,
  onSwitchFormat,
  onCancelEdit,
  onSaveEdit,
  onSubmitTask,
  onOpenEditor,
  onOpenCaptionWorkbench,
  onMoveLyricsBesideAudio,
  onChangeLanguage,
  onChangeModel,
}: MusicCaptionToolsProps) {
  const captionMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!captionMenuOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (!captionMenuRef.current?.contains(event.target as Node)) onSetCaptionMenuOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [captionMenuOpen, onSetCaptionMenuOpen]);

  return (
    <div className="music-lyric-tools" ref={captionMenuRef}>
      {captionEditing && (
        <div className="music-caption-formats" role="tablist" aria-label="字幕格式">
          <button
            role="tab"
            aria-selected={captionFormat === 'lrc'}
            disabled={batchTranscribing}
            onClick={() => onSwitchFormat('lrc')}
          >LRC</button>
          <button
            role="tab"
            aria-selected={captionFormat === 'srt'}
            disabled={batchTranscribing}
            onClick={() => onSwitchFormat('srt')}
          >SRT</button>
        </div>
      )}
      {captionEditing ? (
        <>
          <button className="music-caption-btn" onClick={onCancelEdit}>取消</button>
          <button className="music-caption-btn is-primary" onClick={onSaveEdit}>
            <Save size={13} /><span>保存</span>
          </button>
        </>
      ) : (
        <>
          <button
            className={'music-caption-menu-trigger' + (captionMenuOpen ? ' is-active' : '')}
            onClick={() => onSetCaptionMenuOpen(open => !open)}
            aria-expanded={captionMenuOpen}
            aria-label="歌词与识别选项"
            title="歌词设置与更多操作"
          >
            <MoreHorizontal size={17} />
          </button>

          {captionMenuOpen && (
            <div className="music-caption-popover" role="menu">
              <div className="music-popover-section">
                <button className="music-popover-item" disabled={captionSubmitting || captionTask?.status === 'canceling'} onClick={() => onSubmitTask('single')}>
                  <Sparkles size={14} />
                  <span>{isAudioCaptionTaskActive(captionTask) ? '将当前音频追加到队列' : captionLinesCount ? '后台重新识别歌词' : '后台识别当前音频'}</span>
                </button>
                <button className="music-popover-item" disabled={captionSubmitting} onClick={onOpenEditor}>
                  <Pencil size={14} />
                  <span>手动编辑 / 粘贴文本</span>
                </button>
                <button
                  className="music-popover-item"
                  disabled={captionSubmitting || captionTask?.status === 'canceling' || captionBatchCount === 0}
                  onClick={() => onSubmitTask('batch')}
                >
                  <ListMusic size={14} />
                  <span>{isAudioCaptionTaskActive(captionTask) ? `追加当前列表到队列（${captionBatchCount} 首）` : `快速批量识别当前列表（${captionBatchCount} 首）`}</span>
                </button>
                {onOpenCaptionWorkbench && (
                  <button
                    className="music-popover-item"
                    onClick={onOpenCaptionWorkbench}
                  >
                    <AudioLines size={14} />
                    <span>打开音频转文字工作台</span>
                  </button>
                )}
                {!batchTranscribing && captionData?.lrc && captionData.lrcLocation === 'appdata' && (
                  <button className="music-popover-item" onClick={onMoveLyricsBesideAudio}>
                    <Save size={14} />
                    <span>保存 LRC 到音频目录</span>
                  </button>
                )}
              </div>

              <div className="music-popover-divider" />

              <div className="music-popover-settings">
                <div className="music-popover-setting-row">
                  <span>识别语言</span>
                  <select
                    aria-label="识别语言"
                    value={captionLanguage}
                    disabled={batchTranscribing || transcribing}
                    onChange={event => onChangeLanguage(event.target.value as AudioTranscriptionLanguage)}
                  >
                    <option value="zh">中文</option>
                    <option value="auto">自动</option>
                    <option value="en">英语</option>
                  </select>
                </div>
                <div className="music-popover-setting-row">
                  <span>识别精度</span>
                  <select
                    aria-label="识别精度"
                    value={transcriptionModel}
                    disabled={batchTranscribing || transcribing}
                    onChange={event => onChangeModel(event.target.value as AudioTranscriptionModel)}
                  >
                    <option value="base">标准 · 148 MB</option>
                    <option value="small">高精度 · 488 MB</option>
                  </select>
                </div>
                {selectedCaptionText.trim() && (
                  <p className="music-popover-hint">当前来源：{captionModelLabel}</p>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

interface MusicLyricsStageProps {
  captionEditing: boolean;
  captionFormat: AudioCaptionFormat;
  captionDraft: string;
  captionLines: AudioCaptionLine[];
  activeCaptionIndex: number;
  captionTask: AudioCaptionTask | null;
  captionStatus: string;
  transcribing: boolean;
  onChangeDraft: (draft: string) => void;
  onSeekTo: (seconds: number) => void;
  onOpenCaptionTask: () => void;
  onCancelCaptionWork: () => void;
  onDismissCaptionTask: (taskId: string) => void;
  onClearCaptionStatus: () => void;
}

export function MusicLyricsStage({
  captionEditing,
  captionFormat,
  captionDraft,
  captionLines,
  activeCaptionIndex,
  captionTask,
  captionStatus,
  transcribing,
  onChangeDraft,
  onSeekTo,
  onOpenCaptionTask,
  onCancelCaptionWork,
  onDismissCaptionTask,
  onClearCaptionStatus,
}: MusicLyricsStageProps) {
  const activeCaptionElRef = useRef<HTMLButtonElement | null>(null);
  const captionTaskCounts = captionTask ? audioCaptionTaskCounts(captionTask) : null;
  const currentCaptionItem = captionTask?.items[captionTask.currentIndex];

  useEffect(() => {
    if (!captionEditing && activeCaptionElRef.current) {
      activeCaptionElRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeCaptionIndex, captionEditing]);

  return (
    <section className="music-lyric-stage" aria-label="歌词与字幕">
      {captionEditing ? (
        <textarea
          className="music-caption-editor"
          aria-label={captionFormat === 'lrc' ? '编辑歌词' : '编辑字幕'}
          placeholder="在此粘贴或校对 LRC / SRT 文本…"
          value={captionDraft}
          onChange={event => onChangeDraft(event.target.value)}
          spellCheck={false}
        />
      ) : captionLines.length > 0 ? (
        <div className="music-caption-lines" aria-live="polite">
          {captionLines.map((line, index) => {
            const isCurrent = index === activeCaptionIndex;
            const isPast = activeCaptionIndex >= 0 && index < activeCaptionIndex;
            return (
              <button
                key={`${line.start}-${index}`}
                ref={isCurrent ? activeCaptionElRef : null}
                type="button"
                className={'music-caption-line' + (isCurrent ? ' is-current' : isPast ? ' is-past' : '')}
                onClick={() => onSeekTo(line.start)}
                title={`跳转到 ${formatTime(line.start)}`}
              >
                <span className="music-caption-line-text">{line.text}</span>
                <span className="music-caption-line-time">{formatTime(line.start)}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      {(captionTask || captionStatus) && (
        <div className="music-caption-banners">
          {captionTask && (
            <div className="music-caption-progress" role="status">
              <div className="music-caption-progress-copy">
                {transcribing && <LoaderCircle size={14} className="is-spinning" />}
                <span>{audioCaptionTaskLabels[captionTask.status]}</span>
                <button className="music-progress-details" onClick={onOpenCaptionTask}>查看任务</button>
                {transcribing
                  ? <button className="music-progress-cancel" disabled={captionTask.status === 'canceling'} onClick={onCancelCaptionWork}>停止</button>
                  : <button className="music-progress-cancel" onClick={() => onDismissCaptionTask(captionTask.id)} aria-label="清除字幕任务结果"><X size={13} /></button>}
              </div>
              {transcribing && <>
                <div className="music-caption-progress-track"><span style={{ width: audioCaptionTaskPercent(captionTask) + '%' }} /></div>
                <div className="music-caption-progress-summary">
                  {currentCaptionItem?.name} · {captionTask.progress?.message ?? '正在准备'}
                  {captionTask.progress?.percent != null ? ' ' + Math.round(captionTask.progress.percent) + '%' : ''}
                </div>
                <div className="music-caption-progress-summary">
                  已处理 {captionTaskCounts?.settled} / {captionTask.items.length} 首 · 收起播放器后继续生成
                </div>
              </>}
              {!transcribing && <div className="music-caption-progress-summary">{audioCaptionTaskSummary(captionTask)}</div>}
            </div>
          )}

          {captionStatus && (
            <div className="music-caption-status" role="status">
              <span>{captionStatus}</span>
              <button type="button" className="music-status-dismiss" onClick={onClearCaptionStatus} aria-label="关闭提示">
                <X size={13} />
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
