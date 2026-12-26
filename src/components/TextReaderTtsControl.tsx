import { useEffect, useRef } from 'react';
import { Clock3, Headphones, Pause, Play, SkipBack, SkipForward, Square } from 'lucide-react';
import { TTS_RATES, TTS_SLEEP_OPTIONS, type TtsStatus, type TtsVoiceOption } from './useTextReaderTts';

function formatCountdown(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

interface TextReaderTtsControlProps {
  supported: boolean;
  open: boolean;
  status: TtsStatus;
  rate: number;
  voices: TtsVoiceOption[];
  selectedVoiceUri: string;
  sleepMinutes: number;
  sleepRemainingSec: number;
  disabled: boolean;
  onSetOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  onTogglePlayPause: () => void;
  onStop: () => void;
  onStepParagraph: (delta: -1 | 1) => void;
  onChangeRate: (rate: number) => void;
  onChangeVoice: (voiceURI: string) => void;
  onChangeSleepMinutes: (minutes: number) => void;
}

export function TextReaderTtsControl({
  supported,
  open,
  status,
  rate,
  voices,
  selectedVoiceUri,
  sleepMinutes,
  sleepRemainingSec,
  disabled,
  onSetOpen,
  onTogglePlayPause,
  onStop,
  onStepParagraph,
  onChangeRate,
  onChangeVoice,
  onChangeSleepMinutes,
}: TextReaderTtsControlProps) {
  const anchorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!anchorRef.current?.contains(event.target as Node)) {
        onSetOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open, onSetOpen]);

  if (!supported) return null;

  const isActive = status !== 'idle';

  return (
    <div className="reader-typography-anchor" ref={anchorRef}>
      <button
        type="button"
        className={'reader-icon-btn' + (open || isActive ? ' active' : '')}
        disabled={disabled}
        onClick={() => onSetOpen((prev) => !prev)}
        title={status === 'playing' ? '语音听书（朗读中）' : '本地语音听书'}
        aria-label="本地语音听书"
        aria-expanded={open}
      >
        <Headphones size={17} />
      </button>

      {open && (
        <div className="reader-typography-popover reader-tts-popover" role="dialog" aria-label="本地语音听书设置">
          <div className="reader-tts-transport">
            <button
              type="button"
              className="reader-tts-step"
              onClick={() => onStepParagraph(-1)}
              title="上一段"
              aria-label="朗读上一段"
            >
              <SkipBack size={15} />
            </button>
            <button
              type="button"
              className="reader-tts-play"
              onClick={onTogglePlayPause}
              aria-label={status === 'playing' ? '暂停听书' : '开始听书'}
            >
              {status === 'playing' ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
              <span>{status === 'playing' ? '暂停朗读' : status === 'paused' ? '继续朗读' : '从当前页听书'}</span>
            </button>
            <button
              type="button"
              className="reader-tts-step"
              onClick={() => onStepParagraph(1)}
              title="下一段"
              aria-label="朗读下一段"
            >
              <SkipForward size={15} />
            </button>
            {isActive && (
              <button
                type="button"
                className="reader-tts-step"
                onClick={onStop}
                title="停止听书"
                aria-label="停止听书"
              >
                <Square size={13} fill="currentColor" />
              </button>
            )}
          </div>

          <div className="reader-typo-section">
            <span className="reader-typo-label">朗读语速</span>
            <div className="reader-typo-grid is-cols-5">
              {TTS_RATES.map((value) => (
                <button
                  key={value}
                  type="button"
                  className={'reader-typo-chip' + (rate === value ? ' active' : '')}
                  onClick={() => onChangeRate(value)}
                >
                  {value}×
                </button>
              ))}
            </div>
          </div>

          {voices.length > 0 && (
            <div className="reader-typo-section">
              <span className="reader-typo-label">系统发音人</span>
              <select
                className="reader-tts-select"
                aria-label="选择系统发音人"
                value={selectedVoiceUri}
                onChange={(event) => onChangeVoice(event.target.value)}
              >
                {voices.map((voice) => (
                  <option key={voice.voiceURI} value={voice.voiceURI}>
                    {voice.name} ({voice.lang})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="reader-typo-section">
            <span className="reader-typo-label">
              <Clock3 size={11} style={{ verticalAlign: '-1px', marginRight: 4 }} />
              定时暂停{sleepRemainingSec > 0 ? ` · 剩余 ${formatCountdown(sleepRemainingSec)}` : ''}
            </span>
            <div className="reader-typo-grid is-cols-4">
              {TTS_SLEEP_OPTIONS.map((minutes) => (
                <button
                  key={minutes}
                  type="button"
                  className={'reader-typo-chip' + (sleepMinutes === minutes ? ' active' : '')}
                  onClick={() => onChangeSleepMinutes(minutes)}
                >
                  {minutes === 0 ? '关闭' : `${minutes}分`}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
