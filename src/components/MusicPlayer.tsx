import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  Clock3, FileText, ListMusic, Music2, Pause, Play, Repeat, Repeat1,
  ArrowLeft, ChevronDown, LoaderCircle, MoreHorizontal, Pencil, Save, Shuffle, SkipBack, SkipForward, Sparkles, Volume2, VolumeX, X, SlidersHorizontal,
} from 'lucide-react';
import { AudioCaptionData, AudioCaptionFormat, AudioTranscriptionLanguage, AudioTranscriptionModel, AudioTranscriptionProgress, Video } from '../types';
import { api } from '../api';
import { getActiveCaptionIndex, parseAudioCaptionText } from '../audioCaptions';
import './MusicPlayer.css';

interface MusicPlayerProps {
  video: Video;
  playlist: Video[];
  onSelectTrack: (video: Video) => void;
  onClose: () => void;
}

type RepeatMode = 'off' | 'all' | 'one';
type BatchCaptionProgress = {
  total: number;
  current: number;
  trackName: string;
  completed: number;
  skipped: number;
  failed: number;
  fallback: number;
};
const SLEEP_OPTIONS = [0, 15, 30, 60];

function formatTime(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const remaining = safe % 60;
  return hours
    ? hours + ':' + String(minutes).padStart(2, '0') + ':' + String(remaining).padStart(2, '0')
    : minutes + ':' + String(remaining).padStart(2, '0');
}

function parseTitle(name: string) {
  const parts = name.replace(/\.[^.]+$/, '').split(/\s+-\s+/);
  return parts.length > 1
    ? { title: parts.slice(1).join(' - '), artist: parts[0] }
    : { title: parts[0], artist: '本地音乐' };
}

export function MusicPlayer({ video, playlist, onSelectTrack, onClose }: MusicPlayerProps) {
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState('正在加载音频…');
  const [paused, setPaused] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(video.duration ?? 0);
  const [volume, setVolume] = useState(100);
  const [speed, setSpeed] = useState(1);
  const [muted, setMuted] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('off');
  const [shuffle, setShuffle] = useState(false);
  const [sleepMinutes, setSleepMinutes] = useState(0);
  const [sleepDeadline, setSleepDeadline] = useState<number | null>(null);
  const [sleepRemaining, setSleepRemaining] = useState(0);
  const [artwork, setArtwork] = useState<string | null>(null);
  const [optionsOpen, setOptionsOpen] = useState<'speed' | 'sleep' | null>(null);
  const [captionsOpen, setCaptionsOpen] = useState(false);
  const [captionMenuOpen, setCaptionMenuOpen] = useState(false);
  const [captionData, setCaptionData] = useState<AudioCaptionData | null>(null);
  const [captionFormat, setCaptionFormat] = useState<AudioCaptionFormat>('lrc');
  const [captionLanguage, setCaptionLanguage] = useState<AudioTranscriptionLanguage>('zh');
  const [transcriptionModel, setTranscriptionModel] = useState<AudioTranscriptionModel>('base');
  const [captionEditing, setCaptionEditing] = useState(false);
  const [captionDraft, setCaptionDraft] = useState('');
  const [captionStatus, setCaptionStatus] = useState('');
  const [transcribing, setTranscribing] = useState(false);
  const [transcriptionProgress, setTranscriptionProgress] = useState<AudioTranscriptionProgress | null>(null);
  const [batchTranscribing, setBatchTranscribing] = useState(false);
  const [batchProgress, setBatchProgress] = useState<BatchCaptionProgress | null>(null);

  const seekingRef = useRef(false);
  const initializingRef = useRef(true);
  const onCloseRef = useRef(onClose);
  const optionsRef = useRef<HTMLDivElement>(null);
  const captionMenuRef = useRef<HTMLDivElement>(null);
  const onEndedRef = useRef<() => void>(() => {});
  const endedRef = useRef(false);
  const transcriptionPathRef = useRef<string | null>(null);
  const batchCurrentPathRef = useRef<string | null>(null);
  const transcriptionModeRef = useRef<'single' | 'batch' | null>(null);
  const batchCancelRequestedRef = useRef(false);
  const transcriptionModelTouchedRef = useRef(false);
  const activeCaptionElRef = useRef<HTMLButtonElement | null>(null);

  const { title, artist } = parseTitle(video.name);
  const currentIndex = playlist.findIndex(track => track.path === video.path);
  const orderedPlaylist = playlist.length ? playlist : [video];
  const captionBatchTracks = Array.from(new Map(orderedPlaylist.map(track => [track.path, track])).values());
  const progress = duration > 0 ? Math.min(100, position / duration * 100) : 0;
  const repeatLabel = repeatMode === 'one' ? '单曲循环' : repeatMode === 'all' ? '列表循环' : '不循环';
  const selectedCaptionText = captionFormat === 'lrc' ? captionData?.lrc ?? '' : captionData?.srt ?? '';
  const selectedCaptionModel = captionData?.transcriptionModels?.[captionFormat];
  const captionModelLabel = selectedCaptionModel === 'small' ? '高精度模型' : selectedCaptionModel === 'base' ? '标准模型' : '手动 / 本地文件';
  const captionLines = parseAudioCaptionText(captionFormat, selectedCaptionText);
  const hasAnyCaption = Boolean(captionData?.lrc?.trim() || captionData?.srt?.trim());
  const activeCaptionIndex = getActiveCaptionIndex(captionLines, position);
  const currentLineText = activeCaptionIndex >= 0 ? captionLines[activeCaptionIndex]?.text : captionLines[0]?.text;
  const nextLineText = activeCaptionIndex >= 0 ? captionLines[activeCaptionIndex + 1]?.text : captionLines[1]?.text;
  const batchSettledCount = batchProgress ? batchProgress.completed + batchProgress.skipped + batchProgress.failed : 0;
  const batchPercent = batchProgress?.total
    ? Math.min(100, batchSettledCount / batchProgress.total * 100)
    : 0;
  const isPlaying = ready && !paused;
  const displayIndex = currentIndex >= 0 ? currentIndex + 1 : 1;
  const coverInitial = title.trim().slice(0, 1).toUpperCase() || 'M';
  const languageLabel = captionLanguage === 'zh' ? '中文' : captionLanguage === 'en' ? '英语' : '自动';
  const modelShortLabel = transcriptionModel === 'small' ? '高精度' : '标准';

  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  useEffect(() => {
    let active = true;
    void api.getSetting('audioTranscriptionModel').then(value => {
      if (active && !transcriptionModelTouchedRef.current) {
        setTranscriptionModel(value === 'small' ? 'small' : 'base');
      }
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!optionsOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (!optionsRef.current?.contains(event.target as Node)) setOptionsOpen(null);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [optionsOpen]);
  useEffect(() => {
    if (!captionMenuOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (!captionMenuRef.current?.contains(event.target as Node)) setCaptionMenuOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [captionMenuOpen]);
  useEffect(() => {
    let active = true;
    setArtwork(null);
    void api.getMusicArtwork(video.path).then(value => { if (active) setArtwork(value); }).catch(() => { if (active) setArtwork(null); });
    return () => { active = false; };
  }, [video.path]);

  useEffect(() => {
    if (captionsOpen && !captionEditing && activeCaptionElRef.current) {
      activeCaptionElRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeCaptionIndex, captionsOpen, captionEditing]);

  useEffect(() => {
    let active = true;
    setCaptionData(null);
    setCaptionFormat('lrc');
    setCaptionEditing(false);
    setCaptionMenuOpen(false);
    setCaptionStatus('');
    if (transcriptionModeRef.current !== 'batch') setTranscribing(false);
    setTranscriptionProgress(null);
    void api.getAudioCaptions(video.path).then(result => {
      if (!active) return;
      if (!result.success) {
        setCaptionStatus(result.error ?? '无法读取字幕文件');
        return;
      }
      setCaptionData(result);
      if (!result.lrc?.trim() && result.srt?.trim()) setCaptionFormat('srt');
    }).catch(error => {
      if (active) setCaptionStatus(String(error));
    });
    return () => {
      active = false;
      if (transcriptionModeRef.current === 'single' && transcriptionPathRef.current === video.path) {
        transcriptionPathRef.current = null;
        transcriptionModeRef.current = null;
        void api.cancelAudioTranscription();
      }
    };
  }, [video.path]);

  useEffect(() => api.onAudioTranscriptionProgress(progress => {
    if (batchCurrentPathRef.current) {
      if (progress.filePath === batchCurrentPathRef.current) setTranscriptionProgress(progress);
      return;
    }
    if (progress.filePath !== video.path) return;
    setTranscriptionProgress(progress);
  }), [video.path]);

  useEffect(() => () => {
    if (transcriptionModeRef.current === 'batch') {
      batchCancelRequestedRef.current = true;
      void api.cancelAudioTranscription();
    }
  }, []);

  const generateCaptions = async () => {
    setCaptionMenuOpen(false);
    const overwriteSidecar = Boolean(captionData?.sidecarLrcExists);
    if (overwriteSidecar && !window.confirm(`同一文件夹中已存在“${video.name.replace(/\.[^.]+$/, '')}.lrc”。重新生成会覆盖这份歌词，是否继续？`)) return;
    setCaptionStatus('');
    setCaptionEditing(false);
    setTranscribing(true);
    setTranscriptionProgress({ phase: 'engine', percent: 0, message: '正在准备本地识别' });
    transcriptionPathRef.current = video.path;
    transcriptionModeRef.current = 'single';
    let result: AudioCaptionData;
    try {
      result = await api.generateAudioCaptions(video.path, captionLanguage, overwriteSidecar, transcriptionModel);
    } catch (error) {
      if (transcriptionPathRef.current !== video.path) return;
      transcriptionPathRef.current = null;
      transcriptionModeRef.current = null;
      setTranscribing(false);
      setTranscriptionProgress(null);
      setCaptionStatus(error instanceof Error ? error.message : String(error));
      return;
    }
    if (transcriptionPathRef.current !== video.path) return;
    transcriptionPathRef.current = null;
    transcriptionModeRef.current = null;
    setTranscribing(false);
    setTranscriptionProgress(null);
    if (!result.success) {
      setCaptionStatus(result.error ?? '语音识别失败');
      return;
    }
    setCaptionData(result);
    setCaptionFormat(result.lrc?.trim() ? 'lrc' : 'srt');
    const status = result.lrc?.trim() || result.srt?.trim()
      ? result.lrcLocation === 'sidecar' ? 'LRC 歌词已保存到音频同一文件夹。' : '音频文件夹不可写，LRC 歌词已保存在 MediaNest 数据目录。'
      : '未识别到语音内容';
    setCaptionStatus([status, result.warning].filter(Boolean).join(' '));
  };

  const generatePlaylistCaptions = async () => {
    setCaptionMenuOpen(false);
    if (batchTranscribing || transcribing || captionEditing || captionBatchTracks.length === 0) return;
    batchCancelRequestedRef.current = false;
    transcriptionModeRef.current = 'batch';
    transcriptionPathRef.current = video.path;
    setBatchTranscribing(true);
    setTranscribing(false);
    setTranscriptionProgress(null);
    setCaptionStatus('');
    setBatchProgress({ total: captionBatchTracks.length, current: 0, trackName: '', completed: 0, skipped: 0, failed: 0, fallback: 0 });

    let completed = 0;
    let skipped = 0;
    let failed = 0;
    let fallback = 0;
    let firstError = '';
    let cancelled = false;

    for (let index = 0; index < captionBatchTracks.length; index += 1) {
      if (batchCancelRequestedRef.current) {
        cancelled = true;
        break;
      }
      const track = captionBatchTracks[index];
      setBatchProgress({ total: captionBatchTracks.length, current: index + 1, trackName: track.name, completed, skipped, failed, fallback });
      try {
        const existing = await api.getAudioCaptions(track.path);
        if (!existing.success) throw new Error(existing.error ?? '无法读取现有歌词');
        if (batchCancelRequestedRef.current) {
          cancelled = true;
          break;
        }
        if (existing.sidecarLrcExists) {
          skipped += 1;
          setBatchProgress({ total: captionBatchTracks.length, current: index + 1, trackName: track.name, completed, skipped, failed, fallback });
          continue;
        }
        if (existing.lrc?.trim()) {
          const saved = await api.saveAudioCaption(track.path, 'lrc', existing.lrc);
          if (!saved.success) throw new Error(saved.error ?? '无法将已有歌词保存到音频文件夹');
          if (saved.location === 'appdata') fallback += 1;
          completed += 1;
          setBatchProgress({ total: captionBatchTracks.length, current: index + 1, trackName: track.name, completed, skipped, failed, fallback });
          continue;
        }

        batchCurrentPathRef.current = track.path;
        setTranscribing(true);
        const result = await api.generateAudioCaptions(track.path, captionLanguage, false, transcriptionModel);
        batchCurrentPathRef.current = null;
        setTranscribing(false);
        setTranscriptionProgress(null);
        if (!result.success) {
          if (batchCancelRequestedRef.current || result.error === '识别任务已取消') {
            cancelled = true;
            break;
          }
          throw new Error(result.error ?? '语音识别失败');
        }
        if (result.lrcLocation === 'appdata') fallback += 1;
        completed += 1;
        if (batchCancelRequestedRef.current) {
          cancelled = true;
          break;
        }
      } catch (error) {
        batchCurrentPathRef.current = null;
        setTranscribing(false);
        setTranscriptionProgress(null);
        if (batchCancelRequestedRef.current) {
          cancelled = true;
          break;
        }
        failed += 1;
        firstError ||= `${track.name}，${error instanceof Error ? error.message : String(error)}`;
      }
      setBatchProgress({ total: captionBatchTracks.length, current: index + 1, trackName: track.name, completed, skipped, failed, fallback });
    }

    setBatchProgress(current => current ? { ...current, completed, skipped, failed, fallback } : current);
    batchCurrentPathRef.current = null;
    transcriptionPathRef.current = null;
    transcriptionModeRef.current = null;
    setTranscribing(false);
    setTranscriptionProgress(null);
    setBatchTranscribing(false);
    const summary = `批量处理${cancelled ? '已取消' : '完成'}，生成或迁移 ${completed} 首，跳过已有歌词 ${skipped} 首，失败 ${failed} 首。`;
    const fallbackNote = fallback ? `其中 ${fallback} 首因文件夹不可写，保存在 MediaNest 数据目录。` : '';
    const errorNote = firstError ? `首个错误：${firstError}` : '';
    setCaptionStatus([summary, fallbackNote, errorNote].filter(Boolean).join(' '));
  };

  const cancelCaptionWork = () => {
    if (batchTranscribing) {
      batchCancelRequestedRef.current = true;
      setCaptionStatus('正在停止当前音频识别，随后会结束批量任务。');
    }
    void api.cancelAudioTranscription();
  };

  const saveCaptionEdits = async () => {
    const result = await api.saveAudioCaption(video.path, captionFormat, captionDraft, captionData?.transcriptionModels?.[captionFormat] ?? null);
    if (!result.success) {
      setCaptionStatus(result.error ?? '保存失败');
      return;
    }
    setCaptionData(current => {
      const transcriptionModels = { ...current?.transcriptionModels };
      const model = current?.transcriptionModels?.[captionFormat];
      if (model) transcriptionModels[captionFormat] = model;
      else delete transcriptionModels[captionFormat];
      return {
        success: true,
        source: captionFormat === 'lrc' && result.location === 'sidecar' ? 'sidecar' : 'generated',
        lrc: captionFormat === 'lrc' ? captionDraft : current?.lrc ?? null,
        srt: captionFormat === 'srt' ? captionDraft : current?.srt ?? null,
        transcriptionModels,
        sidecarLrcExists: captionFormat === 'lrc' && result.location === 'sidecar' ? true : current?.sidecarLrcExists,
        lrcLocation: captionFormat === 'lrc' ? result.location : current?.lrcLocation,
      };
    });
    setCaptionEditing(false);
    const status = captionFormat === 'lrc'
      ? result.location === 'sidecar' ? '校对后的 LRC 已保存到音频同一文件夹。' : result.warning ?? '校对后的 LRC 已保存到 MediaNest 数据目录。'
      : '校对后的 SRT 已保存到 MediaNest 数据目录。';
    setCaptionStatus([status, result.warning && result.warning !== status ? result.warning : ''].filter(Boolean).join(' '));
  };

  const moveLyricsBesideAudio = async () => {
    setCaptionMenuOpen(false);
    if (!captionData?.lrc) return;
    if (captionData.sidecarLrcExists && !window.confirm(`同一文件夹中已存在“${video.name.replace(/\.[^.]+$/, '')}.lrc”。保存会覆盖该文件，是否继续？`)) return;
    const result = await api.saveAudioCaption(video.path, 'lrc', captionData.lrc, captionData.transcriptionModels?.lrc ?? null);
    if (!result.success) {
      setCaptionStatus(result.error ?? '保存歌词失败');
      return;
    }
    setCaptionData(current => current ? {
      ...current,
      source: result.location === 'sidecar' ? 'sidecar' : 'generated',
      sidecarLrcExists: result.location === 'sidecar' || current.sidecarLrcExists,
      lrcLocation: result.location,
    } : current);
    const status = result.location === 'sidecar' ? 'LRC 歌词已保存到音频同一文件夹。' : '音频文件夹不可写，歌词已保存在 MediaNest 数据目录。';
    setCaptionStatus([status, result.warning].filter(Boolean).join(' '));
  };

  useEffect(() => {
    let active = true;
    setReady(false);
    setMessage('正在加载音频…');
    setPosition(0);
    setDuration(video.duration ?? 0);
    initializingRef.current = true;
    endedRef.current = false;

    (async () => {
      const [savedVolume, savedSpeed, savedMute] = await Promise.all([
        api.getSetting('playerVolume'), api.getSetting('playerSpeed'), api.getSetting('playerMute'),
      ]);
      if (!active) return;
      const nextVolume = savedVolume ? Number(savedVolume) : 100;
      const nextSpeed = savedSpeed ? Number(savedSpeed) : 1;
      const nextMute = savedMute === 'yes';
      setVolume(nextVolume);
      setSpeed(nextSpeed);
      setMuted(nextMute);
      const result = await api.playVideo(video.path, {
        alertOnError: false,
        playlistPaths: [video.path],
      });
      if (!active) return;
      if (!result.success) {
        setMessage('播放失败：' + (result.error ?? '未知错误'));
        initializingRef.current = false;
        return;
      }
      setReady(true);
      setMessage('');
      await Promise.all([api.setVolume(nextVolume), api.setSpeed(nextSpeed), api.setMuted(nextMute)]);
      window.setTimeout(() => { initializingRef.current = false; }, 300);
    })().catch(error => {
      if (active) {
        setMessage('播放失败：' + String(error));
        initializingRef.current = false;
      }
    });

    const offs = [
      api.onTimePosition(value => { if (!seekingRef.current) setPosition(value); }),
      api.onDuration(value => { if (value > 0) setDuration(value); }),
      api.onPaused(value => setPaused(value)),
      api.onVolume(value => { if (!initializingRef.current) setVolume(Math.round(value)); }),
      api.onSpeed(value => { if (!initializingRef.current) setSpeed(value); }),
      api.onMute(value => { if (!initializingRef.current) setMuted(value); }),
      api.onEnded(() => {
        if (active && !endedRef.current) {
          endedRef.current = true;
          onEndedRef.current();
        }
      }),
      api.onStopped(() => { if (active) onCloseRef.current(); }),
    ];
    return () => {
      active = false;
      offs.forEach(off => off?.());
      void api.stopVideo();
    };
  }, [video.path]);

  const closePlayer = useCallback(async () => {
    await api.stopVideo();
    onClose();
  }, [onClose]);

  const selectRelative = useCallback((direction: -1 | 1) => {
    if (!playlist.length) return;
    const start = currentIndex >= 0 ? currentIndex : 0;
    let nextIndex = start + direction;
    if (shuffle && direction > 0 && playlist.length > 1) {
      do { nextIndex = Math.floor(Math.random() * playlist.length); } while (nextIndex === start);
    }
    if (repeatMode === 'all') nextIndex = (nextIndex + playlist.length) % playlist.length;
    if (nextIndex >= 0 && nextIndex < playlist.length) {
      onSelectTrack(playlist[nextIndex]);
    } else if (direction < 0) {
      void api.seek(0);
    } else {
      void closePlayer();
    }
  }, [playlist, currentIndex, shuffle, repeatMode, onSelectTrack, closePlayer]);

  onEndedRef.current = () => {
    if (repeatMode === 'one') {
      void api.seek(0);
      endedRef.current = false;
      return;
    }
    selectRelative(1);
  };

  useEffect(() => {
    if (!sleepDeadline) {
      setSleepRemaining(0);
      return;
    }
    const update = () => {
      const remaining = Math.max(0, Math.ceil((sleepDeadline - Date.now()) / 1000));
      setSleepRemaining(remaining);
      if (remaining === 0) {
        setSleepDeadline(null);
        setSleepMinutes(0);
        void closePlayer();
      }
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [sleepDeadline, closePlayer]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName))) return;
      if (event.key === 'Escape') { void closePlayer(); return; }
      if (event.code === 'Space') { event.preventDefault(); void api.togglePause(); return; }
      if (event.key === 'ArrowLeft') { void api.seekRelative(-10); return; }
      if (event.key === 'ArrowRight') { void api.seekRelative(10); return; }
      if (event.key === 'ArrowUp') { event.preventDefault(); selectRelative(-1); return; }
      if (event.key === 'ArrowDown') { event.preventDefault(); selectRelative(1); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closePlayer, selectRelative]);

  const seekTo = (value: number) => {
    seekingRef.current = false;
    setPosition(value);
    void api.seek(value);
  };
  const changeVolume = (value: number) => {
    setVolume(value);
    setMuted(value === 0);
    void api.setVolume(value);
    void api.setSetting('playerVolume', String(value));
    void api.setMuted(value === 0);
    void api.setSetting('playerMute', value === 0 ? 'yes' : 'no');
  };
  const toggleMute = () => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    void api.setMuted(nextMuted);
    void api.setSetting('playerMute', nextMuted ? 'yes' : 'no');
  };

  const openEditor = () => {
    setCaptionMenuOpen(false);
    setCaptionDraft(selectedCaptionText);
    setCaptionEditing(true);
  };

  return (
    <div className={'music-player' + (isPlaying ? ' is-playing' : '') + (captionsOpen ? ' has-captions' : '')} aria-label="音乐播放器">
      {artwork && <div className="music-player-bg" aria-hidden="true" style={{ backgroundImage: `url("${artwork}")` }} />}

      <header className="music-player-topbar">
        <div className="music-topbar-left">
          <button className="music-back" onClick={() => void closePlayer()} aria-label="关闭播放器">
            <ArrowLeft size={17} />
            <span>返回媒体库</span>
          </button>
          <span className="music-track-counter">
            {String(displayIndex).padStart(2, '0')} / {String(orderedPlaylist.length).padStart(2, '0')}
          </span>
        </div>

        <div className="music-top-actions">
          <button
            className={'music-pill-btn music-captions-toggle' + (captionsOpen ? ' is-active' : '')}
            onClick={() => setCaptionsOpen(open => !open)}
            title="歌词与字幕"
            aria-label="歌词与字幕"
            aria-expanded={captionsOpen}
          >
            <FileText size={15} />
            <span>歌词</span>
          </button>
          <button
            className={'music-pill-btn' + (queueOpen ? ' is-active' : '')}
            onClick={() => setQueueOpen(open => !open)}
            title="播放队列"
            aria-label="播放队列"
            aria-expanded={queueOpen}
          >
            <ListMusic size={15} />
            <span>队列 · {orderedPlaylist.length}</span>
          </button>
          <button
            className="music-icon-btn music-close-btn"
            onClick={() => void closePlayer()}
            title="关闭播放器 (Esc)"
            aria-label="退出音乐播放"
          >
            <X size={18} />
          </button>
        </div>
      </header>

      <div className="music-player-layout">
        <main className="music-player-main">
          <div className="music-stage">
            <div className="music-cover-column">
              <div className={'music-art' + (artwork ? ' has-artwork' : ' is-placeholder')}>
                {artwork ? (
                  <img src={artwork} alt={title + ' 封面'} onError={() => setArtwork(null)} />
                ) : (
                  <div className="music-art-disc" aria-hidden="true">
                    <div className="music-disc-ring music-disc-ring-outer" />
                    <div className="music-disc-ring music-disc-ring-mid" />
                    <div className="music-disc-core">
                      <span className="music-disc-initial">{coverInitial}</span>
                    </div>
                    <div className="music-disc-meta">
                      <Music2 size={14} />
                      <span>{video.ext.replace('.', '').toUpperCase() || 'AUDIO'}</span>
                    </div>
                  </div>
                )}
              </div>

              {captionsOpen && (
                <div className="music-now-copy music-now-copy-compact">
                  <h1 title={title}>{title}</h1>
                  <p>{artist}</p>
                  <div className="music-file-details">
                    <span>{video.ext.replace('.', '').toUpperCase()}</span>
                    {video.audio_codec && <span>{video.audio_codec.toUpperCase()}</span>}
                    <span>{formatTime(duration)}</span>
                  </div>
                </div>
              )}
            </div>

            {captionsOpen ? (
              <section className="music-captions-panel" aria-label="歌词与字幕">
                <header className="music-captions-bar">
                  <div className="music-captions-bar-left">
                    {(hasAnyCaption || captionEditing) ? (
                      <>
                        <div className="music-caption-formats" role="tablist" aria-label="字幕格式">
                          <button role="tab" aria-selected={captionFormat === 'lrc'} disabled={batchTranscribing} onClick={() => { setCaptionFormat('lrc'); setCaptionEditing(false); }}>LRC</button>
                          <button role="tab" aria-selected={captionFormat === 'srt'} disabled={batchTranscribing} onClick={() => { setCaptionFormat('srt'); setCaptionEditing(false); }}>SRT</button>
                        </div>
                        {selectedCaptionText.trim() && (
                          <span className="music-caption-meta-tag" title="识别精度设置仅影响新生成的字幕">{captionModelLabel}</span>
                        )}
                      </>
                    ) : (
                      <span className="music-captions-bar-title">歌词与字幕</span>
                    )}
                  </div>

                  <div className="music-captions-bar-right" ref={captionMenuRef}>
                    {captionEditing ? (
                      <>
                        <button className="music-caption-btn" onClick={() => setCaptionEditing(false)}>取消</button>
                        <button className="music-caption-btn is-primary" onClick={() => void saveCaptionEdits()}>
                          <Save size={14} /><span>保存</span>
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          className={'music-caption-menu-trigger' + (captionMenuOpen ? ' is-active' : '')}
                          onClick={() => setCaptionMenuOpen(open => !open)}
                          aria-expanded={captionMenuOpen}
                          aria-label="歌词与识别选项"
                          title="识别设置与更多操作"
                        >
                          <MoreHorizontal size={17} />
                        </button>

                        {captionMenuOpen && (
                          <div className="music-caption-popover" role="menu">
                            <div className="music-popover-section">
                              <button className="music-popover-item" disabled={transcribing || batchTranscribing} onClick={() => void generateCaptions()}>
                                <Sparkles size={14} />
                                <span>{captionLines.length ? '重新识别歌词' : '识别当前音频'}</span>
                              </button>
                              <button className="music-popover-item" disabled={transcribing || batchTranscribing} onClick={openEditor}>
                                <Pencil size={14} />
                                <span>手动编辑 / 粘贴文本</span>
                              </button>
                              <button
                                className="music-popover-item"
                                disabled={transcribing || batchTranscribing || captionBatchTracks.length === 0}
                                onClick={() => void generatePlaylistCaptions()}
                              >
                                <ListMusic size={14} />
                                <span>批量识别队列（{captionBatchTracks.length} 首）</span>
                              </button>
                              {!batchTranscribing && captionData?.lrc && captionData.lrcLocation === 'appdata' && (
                                <button className="music-popover-item" onClick={() => void moveLyricsBesideAudio()}>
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
                                  onChange={event => setCaptionLanguage(event.target.value as AudioTranscriptionLanguage)}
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
                                  onChange={event => {
                                    const model = event.target.value as AudioTranscriptionModel;
                                    transcriptionModelTouchedRef.current = true;
                                    setTranscriptionModel(model);
                                    void api.setSetting('audioTranscriptionModel', model);
                                  }}
                                >
                                  <option value="base">标准 · 148 MB</option>
                                  <option value="small">高精度 · 488 MB</option>
                                </select>
                              </div>
                              <p className="music-popover-hint">本地 Whisper 识别，首次使用将自动下载所选模型。</p>
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </header>

                {captionEditing ? (
                  <textarea
                    className="music-caption-editor"
                    aria-label={captionFormat === 'lrc' ? '编辑歌词' : '编辑字幕'}
                    placeholder="在此粘贴或校对 LRC / SRT 文本…"
                    value={captionDraft}
                    onChange={event => setCaptionDraft(event.target.value)}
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
                          onClick={() => seekTo(line.start)}
                          title={`跳转到 ${formatTime(line.start)}`}
                        >
                          <span className="music-caption-line-text">{line.text}</span>
                          <span className="music-caption-line-time">{formatTime(line.start)}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="music-caption-empty">
                    <div className="music-caption-empty-icon">
                      <FileText size={22} />
                    </div>
                    <h2>暂无歌词</h2>
                    <p>使用本地语音识别生成同步歌词，或直接手动粘贴校对</p>
                    {!(transcribing || batchTranscribing) && (
                      <>
                        <button className="music-caption-cta" onClick={() => void generateCaptions()}>
                          <Sparkles size={15} />
                          <span>生成歌词</span>
                        </button>
                        <div className="music-caption-empty-links">
                          <button type="button" onClick={openEditor}>手动粘贴</button>
                          <span aria-hidden="true">·</span>
                          <button type="button" onClick={() => setCaptionMenuOpen(true)}>
                            <SlidersHorizontal size={12} />
                            <span>{languageLabel} / {modelShortLabel}</span>
                          </button>
                          {captionBatchTracks.length > 1 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <button type="button" onClick={() => void generatePlaylistCaptions()}>
                                批量识别 ({captionBatchTracks.length})
                              </button>
                            </>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}

                {(batchProgress || (transcribing && transcriptionProgress) || captionStatus) && (
                  <div className="music-caption-banners">
                    {batchProgress && (
                      <div className="music-caption-progress" role="status">
                        <div className="music-caption-progress-copy">
                          <span>{batchTranscribing ? `批量识别 ${batchProgress.current} / ${batchProgress.total}` : `批量完成（${batchProgress.total} 首）`}</span>
                          {batchProgress.trackName && <span className="music-caption-batch-track" title={batchProgress.trackName}>{batchProgress.trackName}</span>}
                          {batchTranscribing && (
                            <button className="music-progress-cancel" onClick={cancelCaptionWork}>停止</button>
                          )}
                        </div>
                        <div className="music-caption-progress-track"><span style={{ width: `${batchPercent}%` }} /></div>
                        <div className="music-caption-progress-summary">
                          成功 {batchProgress.completed} · 跳过 {batchProgress.skipped} · 失败 {batchProgress.failed}{batchProgress.fallback ? ` · 存至数据目录 ${batchProgress.fallback}` : ''}
                        </div>
                        {batchTranscribing && transcriptionProgress && (
                          <div className="music-caption-progress-copy music-caption-batch-detail">
                            <LoaderCircle size={13} className="is-spinning" />
                            <span>{transcriptionProgress.message}</span>
                            {transcriptionProgress.percent !== null && <span>{Math.round(transcriptionProgress.percent)}%</span>}
                          </div>
                        )}
                      </div>
                    )}

                    {transcribing && transcriptionProgress && !batchTranscribing && (
                      <div className="music-caption-progress" role="status">
                        <div className="music-caption-progress-copy">
                          <LoaderCircle size={14} className="is-spinning" />
                          <span>{transcriptionProgress.message}</span>
                          {transcriptionProgress.percent !== null && <span className="music-progress-pct">{Math.round(transcriptionProgress.percent)}%</span>}
                          <button className="music-progress-cancel" onClick={cancelCaptionWork}>取消</button>
                        </div>
                        {transcriptionProgress.percent !== null && (
                          <div className="music-caption-progress-track">
                            <span style={{ width: `${Math.max(0, Math.min(100, transcriptionProgress.percent))}%` }} />
                          </div>
                        )}
                      </div>
                    )}

                    {captionStatus && (
                      <div className="music-caption-status" role="status">
                        <span>{captionStatus}</span>
                        <button type="button" className="music-status-dismiss" onClick={() => setCaptionStatus('')} aria-label="关闭提示">
                          <X size={13} />
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </section>
            ) : (
              <div className="music-now-copy">
                <div className="music-state-pill">
                  <span className={'music-eq-bars' + (isPlaying ? ' is-animated' : '')} aria-hidden="true">
                    <i /><i /><i />
                  </span>
                  <span>{!ready ? '正在准备' : paused ? '已暂停' : '正在播放'}</span>
                </div>
                <h1 title={title}>{title}</h1>
                <p className="music-artist">{artist}</p>
                <div className="music-file-details">
                  <span>{video.ext.replace('.', '').toUpperCase()}</span>
                  {video.audio_codec && <span>{video.audio_codec.toUpperCase()}</span>}
                  <span>{formatTime(duration)}</span>
                </div>
                {message && <div className="music-status" role="status">{message}</div>}

                {currentLineText && (
                  <button type="button" className="music-lyric-preview" onClick={() => setCaptionsOpen(true)} title="点击展开完整歌词与字幕">
                    <span className="music-lyric-preview-current">{currentLineText}</span>
                    {nextLineText && <span className="music-lyric-preview-next">{nextLineText}</span>}
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="music-player-dock">
            <div className="music-seek-bar">
              <span className="music-time-label">{formatTime(position)}</span>
              <input
                aria-label="播放进度"
                className="music-seek app-range"
                type="range"
                min={0}
                max={Math.max(1, duration)}
                step="any"
                value={Math.min(position, duration || 0)}
                style={{ '--range-progress': progress + '%' } as CSSProperties}
                onChange={event => { seekingRef.current = true; setPosition(Number(event.target.value)); }}
                onPointerUp={event => seekTo(Number(event.currentTarget.value))}
                onKeyUp={event => seekTo(Number(event.currentTarget.value))}
              />
              <span className="music-time-label music-time-remaining">{duration ? '-' + formatTime(duration - position) : 'LIVE'}</span>
            </div>

            <footer className="music-player-footer">
              <div className="music-volume-control">
                <button className="music-icon-btn" onClick={toggleMute} title={muted ? '取消静音' : '静音'} aria-label={muted ? '取消静音' : '静音'}>
                  {muted || volume === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}
                </button>
                <input
                  aria-label="音量"
                  className="music-volume-slider app-range"
                  type="range"
                  min={0}
                  max={100}
                  value={volume}
                  style={{ '--range-progress': volume + '%' } as CSSProperties}
                  onChange={event => changeVolume(Number(event.target.value))}
                />
                <span className="music-volume-value">{volume}%</span>
              </div>

              <div className="music-transport-controls">
                <button
                  className={'music-icon-btn music-secondary' + (shuffle ? ' is-active' : '')}
                  onClick={() => setShuffle(value => !value)}
                  title="随机播放"
                  aria-label="随机播放"
                  aria-pressed={shuffle}
                >
                  <Shuffle size={17} />
                </button>
                <button className="music-icon-btn music-secondary" onClick={() => selectRelative(-1)} title="上一首" aria-label="上一首">
                  <SkipBack size={20} />
                </button>
                <button
                  className="music-main-play"
                  onClick={() => void api.togglePause()}
                  disabled={!ready}
                  title={paused ? '播放 (空格)' : '暂停 (空格)'}
                  aria-label={paused ? '播放' : '暂停'}
                >
                  {paused ? <Play size={22} fill="currentColor" /> : <Pause size={22} fill="currentColor" />}
                </button>
                <button className="music-icon-btn music-secondary" onClick={() => selectRelative(1)} title="下一首" aria-label="下一首">
                  <SkipForward size={20} />
                </button>
                <button
                  className={'music-icon-btn music-secondary' + (repeatMode !== 'off' ? ' is-active' : '')}
                  onClick={() => setRepeatMode(mode => mode === 'off' ? 'all' : mode === 'all' ? 'one' : 'off')}
                  title={repeatLabel}
                  aria-label={repeatLabel}
                  aria-pressed={repeatMode !== 'off'}
                >
                  {repeatMode === 'one' ? <Repeat1 size={17} /> : <Repeat size={17} />}
                </button>
              </div>

              <div className="music-playback-options" ref={optionsRef}>
                <div className="music-option">
                  <button
                    className={'music-option-trigger' + (speed !== 1 ? ' is-active' : '')}
                    aria-label="播放速度"
                    aria-expanded={optionsOpen === 'speed'}
                    onClick={() => setOptionsOpen(value => value === 'speed' ? null : 'speed')}
                  >
                    <span>{speed}×</span>
                    <ChevronDown size={13} />
                  </button>
                  {optionsOpen === 'speed' && (
                    <div className="music-option-menu" role="menu" aria-label="选择播放速度">
                      {[0.75, 1, 1.25, 1.5, 2].map(value => (
                        <button key={value} role="menuitemradio" aria-checked={speed === value} onClick={() => {
                          setSpeed(value);
                          void api.setSpeed(value);
                          void api.setSetting('playerSpeed', String(value));
                          setOptionsOpen(null);
                        }}>{value}×</button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="music-option">
                  <button
                    className={'music-option-trigger' + (sleepRemaining > 0 ? ' is-active' : '')}
                    aria-label="睡眠定时"
                    aria-expanded={optionsOpen === 'sleep'}
                    onClick={() => setOptionsOpen(value => value === 'sleep' ? null : 'sleep')}
                  >
                    <Clock3 size={14} />
                    <span>{sleepRemaining ? formatTime(sleepRemaining) : '定时关闭'}</span>
                    <ChevronDown size={13} />
                  </button>
                  {optionsOpen === 'sleep' && (
                    <div className="music-option-menu" role="menu" aria-label="选择定时关闭">
                      {SLEEP_OPTIONS.map(minutes => (
                        <button key={minutes} role="menuitemradio" aria-checked={sleepMinutes === minutes} onClick={() => {
                          setSleepMinutes(minutes);
                          setSleepDeadline(minutes ? Date.now() + minutes * 60_000 : null);
                          setOptionsOpen(null);
                        }}>{minutes ? minutes + ' 分钟后' : '关闭定时'}</button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </footer>
          </div>
        </main>

        {queueOpen && (
          <aside className="music-queue" aria-label="播放队列">
            <div className="music-queue-heading">
              <div>
                <strong>播放队列</strong>
                <span>{orderedPlaylist.length} 首本地音乐</span>
              </div>
              <button className="music-icon-btn" title="收起播放队列" onClick={() => setQueueOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="music-queue-list">
              {orderedPlaylist.map((track, index) => {
                const trackDetails = parseTitle(track.name);
                const isCurrent = track.path === video.path;
                return (
                  <button
                    key={track.path}
                    className={'music-queue-track' + (isCurrent ? ' is-current' : '')}
                    onClick={() => onSelectTrack(track)}
                    aria-current={isCurrent ? 'true' : undefined}
                  >
                    <span className="music-queue-index">
                      {isCurrent ? (
                        <span className={'music-eq-bars' + (isPlaying ? ' is-animated' : '')} aria-hidden="true">
                          <i /><i /><i />
                        </span>
                      ) : String(index + 1).padStart(2, '0')}
                    </span>
                    <span className="music-queue-track-copy">
                      <strong>{trackDetails.title}</strong>
                      <small>{trackDetails.artist}</small>
                    </span>
                    <span className="music-queue-duration">{formatTime(track.duration ?? 0)}</span>
                  </button>
                );
              })}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
