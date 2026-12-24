import { useCallback, useEffect, useRef, useState, type CSSProperties, type WheelEvent } from 'react';
import {
  AudioLines, Clock3, ListMusic, Music2, Pause, Play, Repeat, Repeat1,
  ChevronDown, ChevronUp, LoaderCircle, MoreHorizontal, Pencil, Save, Shuffle, SkipBack, SkipForward, Sparkles, Volume2, VolumeX, X,
} from 'lucide-react';
import { AudioCaptionData, AudioCaptionFormat, AudioCaptionTask, AudioTranscriptionLanguage, AudioTranscriptionModel, Video } from '../types';
import { api } from '../api';
import { getActiveCaptionIndex, parseAudioCaptionText } from '../audioCaptions';
import { audioCaptionPathKey, audioCaptionTaskCounts, audioCaptionTaskLabels, audioCaptionTaskPercent, audioCaptionTaskSummary, isAudioCaptionTaskActive } from '../audioCaptionTasks';
import './MusicPlayer.css';

interface MusicPlayerProps {
  video: Video;
  captionTask: AudioCaptionTask | null;
  onOpenCaptionTask: () => void;
  onOpenCaptionWorkbench?: () => void;
  playlist: Video[];
  minimized?: boolean;
  compactCorner?: boolean;
  liftAboveBar?: boolean;
  onMinimize?: () => void;
  onExpand?: () => void;
  onSelectTrack: (video: Video) => void;
  onClose: () => void;
}

type RepeatMode = 'off' | 'all' | 'one';
const SLEEP_OPTIONS = [0, 15, 30, 60];
const WHEEL_MIN_HINT_KEY = 'medianest:hint:music-wheel-min';
const WHEEL_MAX_HINT_KEY = 'medianest:hint:music-wheel-max';

function readHintSeen(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === '1';
  } catch {
    return true;
  }
}

function writeHintSeen(key: string) {
  try {
    window.localStorage.setItem(key, '1');
  } catch {
    // ignore storage errors
  }
}

function WheelMouseIcon({ direction }: { direction: 'down' | 'up' }) {
  return (
    <span className={`music-wheel-mouse is-${direction}`} aria-hidden="true">
      <svg width="16" height="22" viewBox="0 0 16 22" fill="none">
        <rect x="1.25" y="1.25" width="13.5" height="19.5" rx="6.75" stroke="currentColor" strokeWidth="1.5" />
        <rect className="music-wheel-dot" x="6.75" y="5.5" width="2.5" height="5" rx="1.25" fill="currentColor" />
      </svg>
      <span className="music-wheel-arrows">
        <i />
        <i />
      </span>
    </span>
  );
}

function formatTime(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const remaining = safe % 60;
  return hours
    ? hours + ':' + String(minutes).padStart(2, '0') + ':' + String(remaining).padStart(2, '0')
    : String(minutes).padStart(2, '0') + ':' + String(remaining).padStart(2, '0');
}

function parseTitle(name: string) {
  const parts = name.replace(/\.[^.]+$/, '').split(/\s+-\s+/);
  return parts.length > 1
    ? { title: parts.slice(1).join(' - '), artist: parts[0] }
    : { title: parts[0], artist: '本地音乐' };
}

export function MusicPlayer({
  video,
  playlist,
  minimized = false,
  compactCorner = false,
  liftAboveBar = false,
  onMinimize,
  onExpand,
  onSelectTrack,
  onClose,
  captionTask,
  onOpenCaptionTask,
  onOpenCaptionWorkbench,
}: MusicPlayerProps) {
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState('正在加载音频…');
  const [paused, setPaused] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(video.duration ?? 0);
  const [volume, setVolume] = useState(100);
  const [speed, setSpeed] = useState(1);
  const [muted, setMuted] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [queueMounted, setQueueMounted] = useState(false);
  const [closing, setClosing] = useState(false);
  const [folderPlaylist, setFolderPlaylist] = useState<Video[] | null>(null);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('off');
  const [shuffle, setShuffle] = useState(false);
  const [sleepMinutes, setSleepMinutes] = useState(0);
  const [sleepDeadline, setSleepDeadline] = useState<number | null>(null);
  const [sleepRemaining, setSleepRemaining] = useState(0);
  const [artwork, setArtwork] = useState<string | null>(null);
  const [optionsOpen, setOptionsOpen] = useState<'speed' | 'sleep' | null>(null);
  const [captionMenuOpen, setCaptionMenuOpen] = useState(false);
  const [captionData, setCaptionData] = useState<AudioCaptionData | null>(null);
  const [captionFormat, setCaptionFormat] = useState<AudioCaptionFormat>('lrc');
  const [captionLanguage, setCaptionLanguage] = useState<AudioTranscriptionLanguage>('zh');
  const [transcriptionModel, setTranscriptionModel] = useState<AudioTranscriptionModel>('base');
  const [captionEditing, setCaptionEditing] = useState(false);
  const [captionDraft, setCaptionDraft] = useState('');
  const [captionStatus, setCaptionStatus] = useState('');
  const [captionSubmitting, setCaptionSubmitting] = useState(false);
  const [showMinHint, setShowMinHint] = useState(false);
  const [showMaxHint, setShowMaxHint] = useState(false);

  const seekingRef = useRef(false);
  const initializingRef = useRef(true);
  const onCloseRef = useRef(onClose);
  const optionsRef = useRef<HTMLDivElement>(null);
  const captionMenuRef = useRef<HTMLDivElement>(null);
  const onEndedRef = useRef<() => void>(() => {});
  const endedRef = useRef(false);
  const currentPathRef = useRef(video.path);
  currentPathRef.current = video.path;
  const transcriptionModelTouchedRef = useRef(false);
  const activeCaptionElRef = useRef<HTMLButtonElement | null>(null);
  const closingRef = useRef(false);
  const queueTimerRef = useRef<number | null>(null);
  const wheelCooldownRef = useRef(0);

  const { title, artist } = parseTitle(video.name);
  const effectivePlaylist = playlist.length > 1
    ? playlist
    : folderPlaylist && folderPlaylist.length > 0
      ? folderPlaylist
      : playlist.length
        ? playlist
        : [video];
  const currentIndex = effectivePlaylist.findIndex(track => track.path === video.path);
  const orderedPlaylist = effectivePlaylist;
  const captionBatchTracks = Array.from(new Map(orderedPlaylist.map(track => [track.path, track])).values());
  const progress = duration > 0 ? Math.min(100, position / duration * 100) : 0;
  const repeatLabel = repeatMode === 'one' ? '单曲循环' : repeatMode === 'all' ? '列表循环' : '不循环';
  const selectedCaptionText = captionFormat === 'lrc' ? captionData?.lrc ?? '' : captionData?.srt ?? '';
  const selectedCaptionModel = captionData?.transcriptionModels?.[captionFormat];
  const captionModelLabel = selectedCaptionModel === 'small' ? '高精度模型' : selectedCaptionModel === 'base' ? '标准模型' : '本地歌词';
  const captionLines = parseAudioCaptionText(captionFormat, selectedCaptionText);
  const transcribing = captionSubmitting || isAudioCaptionTaskActive(captionTask);
  const batchTranscribing = transcribing && captionTask?.mode === 'batch';
  const showLyrics = captionLines.length > 0 || captionEditing || Boolean(captionTask) || Boolean(captionStatus);
  const activeCaptionIndex = getActiveCaptionIndex(captionLines, position);
  const captionTaskCounts = captionTask ? audioCaptionTaskCounts(captionTask) : null;
  const currentCaptionItem = captionTask?.items[captionTask.currentIndex];
  const trackCaptionStatus = captionTask?.items.find(item => audioCaptionPathKey(item.path) === audioCaptionPathKey(video.path))?.status;
  const isPlaying = ready && !paused;
  const coverInitial = title.trim().slice(0, 1).toUpperCase() || 'M';
  const extTag = video.ext.replace('.', '').toUpperCase() || 'AUDIO';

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
    if (playlist.length > 1 || video.folder_id == null) {
      setFolderPlaylist(null);
      return;
    }
    let active = true;
    void api.getVideos({ folderId: video.folder_id, mediaType: 'audio', sortBy: 'name', sortDir: 'asc' }).then(items => {
      if (!active) return;
      const valid = items.filter(item => item.marked_for_deletion !== 1);
      if (valid.length > 0) setFolderPlaylist(valid);
    }).catch(() => {});
    return () => { active = false; };
  }, [playlist.length, video.folder_id]);

  useEffect(() => {
    if (queueTimerRef.current != null) {
      window.clearTimeout(queueTimerRef.current);
      queueTimerRef.current = null;
    }
    if (queueOpen) {
      setQueueMounted(true);
    } else if (queueMounted) {
      queueTimerRef.current = window.setTimeout(() => {
        setQueueMounted(false);
        queueTimerRef.current = null;
      }, 240);
    }
    return () => {
      if (queueTimerRef.current != null) {
        window.clearTimeout(queueTimerRef.current);
        queueTimerRef.current = null;
      }
    };
  }, [queueOpen, queueMounted]);

  useEffect(() => {
    if (showLyrics && !captionEditing && activeCaptionElRef.current) {
      activeCaptionElRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeCaptionIndex, showLyrics, captionEditing]);

  useEffect(() => {
    let active = true;
    setCaptionData(null);
    setCaptionFormat('lrc');
    setCaptionEditing(false);
    setCaptionMenuOpen(false);
    setCaptionStatus('');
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
    return () => { active = false; };
  }, [video.path, trackCaptionStatus]);

  const submitCaptionTask = async (mode: 'single' | 'batch') => {
    setCaptionMenuOpen(false);
    if (captionEditing) return;
    const requestPath = video.path;
    setCaptionStatus('');
    if (isAudioCaptionTaskActive(captionTask)) {
      if (captionTask?.status === 'canceling') return;
      const tracks = mode === 'single' ? [video] : captionBatchTracks;
      setCaptionSubmitting(true);
      try {
        const result = await api.appendAudioCaptionTracks(tracks.map(track => ({ path: track.path, name: track.name })));
        if (currentPathRef.current === requestPath) {
          if (!result.success) setCaptionStatus(result.error ?? '无法追加到识别队列');
          else setCaptionStatus(result.added ? `已追加 ${result.added} 首到当前识别队列。` : '所选音频已在当前队列中。');
        }
      } catch (error) {
        if (currentPathRef.current === requestPath) setCaptionStatus(error instanceof Error ? error.message : String(error));
      } finally {
        setCaptionSubmitting(false);
      }
      return;
    }
    if (captionSubmitting) return;
    const overwriteSidecar = mode === 'single' && Boolean(captionData?.sidecarLrcExists);
    if (overwriteSidecar && !window.confirm('同一文件夹中已存在同名 LRC。重新生成将覆盖这份歌词，是否继续？')) return;
    setCaptionSubmitting(true);
    try {
      const tracks = mode === 'single' ? [video] : captionBatchTracks;
      const result = await api.startAudioCaptionTask({
        mode, tracks: tracks.map(track => ({ path: track.path, name: track.name })),
        language: captionLanguage, model: transcriptionModel, overwriteSidecar,
      });
      if (!result.success && currentPathRef.current === requestPath) {
        setCaptionStatus(result.error ?? '无法启动字幕后台任务');
      }
    } catch (error) {
      if (currentPathRef.current === requestPath) setCaptionStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setCaptionSubmitting(false);
    }
  };

  const cancelCaptionWork = () => {
    if (captionTask) void api.cancelAudioCaptionTask(captionTask.id);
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
    if (closingRef.current) return;
    closingRef.current = true;
    if (!minimized) {
      setClosing(true);
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (!reduced) {
        await new Promise(resolve => window.setTimeout(resolve, 240));
      }
    }
    await api.stopVideo();
    onClose();
  }, [onClose, minimized]);

  const minimizePlayer = useCallback(async () => {
    if (!onMinimize) {
      await closePlayer();
      return;
    }
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!reduced) {
      await new Promise(resolve => window.setTimeout(resolve, 220));
    }
    setClosing(false);
    closingRef.current = false;
    setQueueOpen(false);
    setOptionsOpen(null);
    setCaptionMenuOpen(false);
    onMinimize();
  }, [onMinimize, closePlayer]);

  const selectRelative = useCallback((direction: -1 | 1) => {
    if (!effectivePlaylist.length) return;
    const start = currentIndex >= 0 ? currentIndex : 0;
    let nextIndex = start + direction;
    if (shuffle && direction > 0 && effectivePlaylist.length > 1) {
      do { nextIndex = Math.floor(Math.random() * effectivePlaylist.length); } while (nextIndex === start);
    }
    if (repeatMode === 'all') nextIndex = (nextIndex + effectivePlaylist.length) % effectivePlaylist.length;
    if (nextIndex >= 0 && nextIndex < effectivePlaylist.length) {
      onSelectTrack(effectivePlaylist[nextIndex]);
    } else if (direction < 0) {
      void api.seek(0);
    } else {
      void closePlayer();
    }
  }, [effectivePlaylist, currentIndex, shuffle, repeatMode, onSelectTrack, closePlayer]);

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
    if (minimized) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName))) return;
      if (event.key === 'Escape') { void minimizePlayer(); return; }
      if (event.code === 'Space') { event.preventDefault(); void api.togglePause(); return; }
      if (event.key === 'ArrowLeft') { void api.seekRelative(-10); return; }
      if (event.key === 'ArrowRight') { void api.seekRelative(10); return; }
      if (event.key === 'ArrowUp') { event.preventDefault(); selectRelative(-1); return; }
      if (event.key === 'ArrowDown') { event.preventDefault(); selectRelative(1); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [minimized, minimizePlayer, selectRelative]);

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

  const dismissMinHint = useCallback(() => {
    writeHintSeen(WHEEL_MIN_HINT_KEY);
    setShowMinHint(false);
  }, []);

  const dismissMaxHint = useCallback(() => {
    writeHintSeen(WHEEL_MAX_HINT_KEY);
    setShowMaxHint(false);
  }, []);

  useEffect(() => {
    if (minimized || !onMinimize || readHintSeen(WHEEL_MIN_HINT_KEY)) {
      setShowMinHint(false);
      return;
    }
    const showTimer = window.setTimeout(() => setShowMinHint(true), 680);
    const hideTimer = window.setTimeout(() => dismissMinHint(), 7200);
    return () => {
      window.clearTimeout(showTimer);
      window.clearTimeout(hideTimer);
    };
  }, [minimized, onMinimize, dismissMinHint]);

  useEffect(() => {
    if (!minimized || compactCorner || !onExpand || readHintSeen(WHEEL_MAX_HINT_KEY)) {
      setShowMaxHint(false);
      return;
    }
    const showTimer = window.setTimeout(() => setShowMaxHint(true), 320);
    const hideTimer = window.setTimeout(() => dismissMaxHint(), 6200);
    return () => {
      window.clearTimeout(showTimer);
      window.clearTimeout(hideTimer);
    };
  }, [minimized, compactCorner, onExpand, dismissMaxHint]);

  const handleMiniWheel = useCallback((event: WheelEvent<HTMLElement>) => {
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target?.closest('.music-mini-volume')) return;
    if (event.deltaY >= -12) return;
    event.preventDefault();
    const now = Date.now();
    if (now - wheelCooldownRef.current < 360) return;
    wheelCooldownRef.current = now;
    dismissMaxHint();
    onExpand?.();
  }, [onExpand, dismissMaxHint]);

  const handleFullscreenWheel = useCallback((event: WheelEvent<HTMLDivElement>) => {
    if (event.deltaY <= 12 || closingRef.current) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target?.closest('.music-caption-lines, .music-caption-editor, .music-queue, .music-caption-popover, .music-popover')) return;
    const now = Date.now();
    if (now - wheelCooldownRef.current < 360) return;
    wheelCooldownRef.current = now;
    dismissMinHint();
    void minimizePlayer();
  }, [minimizePlayer, dismissMinHint]);

  const activeLyricText = activeCaptionIndex >= 0 ? captionLines[activeCaptionIndex]?.text ?? '' : '';

  if (minimized) {
    return (
      <aside
        className={
          'music-mini-player'
          + (isPlaying ? ' is-playing' : '')
          + (compactCorner ? ' is-compact-corner' : '')
          + (liftAboveBar ? ' is-lifted' : '')
        }
        aria-label="后台音频播放条"
        onWheel={handleMiniWheel}
      >
        {showMaxHint && (
          <div className="music-wheel-hint is-mini-hint" role="status">
            <WheelMouseIcon direction="up" />
            <span>悬停向上滚轮，可展开全屏播放</span>
            <button type="button" className="music-wheel-hint-close" onClick={dismissMaxHint} aria-label="关闭提示">
              <X size={12} />
            </button>
          </div>
        )}
        <div
          className="music-mini-progress"
          role="slider"
          aria-label="播放进度"
          aria-valuemin={0}
          aria-valuemax={Math.max(1, Math.floor(duration))}
          aria-valuenow={Math.floor(position)}
          tabIndex={0}
          onClick={event => {
            if (duration <= 0) return;
            const rect = event.currentTarget.getBoundingClientRect();
            const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / Math.max(1, rect.width)));
            seekTo(ratio * duration);
          }}
        >
          <span className="music-mini-progress-fill" style={{ width: `${progress}%` }} />
        </div>

        <button
          type="button"
          className="music-mini-main"
          onClick={() => { dismissMaxHint(); onExpand?.(); }}
          title="点击展开音频播放器"
        >
          <span className="music-mini-disc" aria-hidden="true">
            {artwork ? (
              <img src={artwork} alt="" onError={() => setArtwork(null)} />
            ) : (
              <span className="music-mini-disc-core">
                <Music2 size={14} strokeWidth={2} />
              </span>
            )}
          </span>
          <span className="music-mini-copy">
            <strong className="music-mini-title">{title}</strong>
            <span className={'music-mini-sub' + (activeLyricText ? ' is-lyric' : '')}>
              {activeLyricText || `${formatTime(position)} / ${formatTime(duration)}`}
            </span>
          </span>
        </button>

        <div className="music-mini-controls">
          <button
            type="button"
            className="music-mini-btn"
            onClick={() => selectRelative(-1)}
            aria-label="上一首"
            title="上一首"
          >
            <SkipBack size={15} />
          </button>
          <button
            type="button"
            className="music-mini-play"
            onClick={() => void api.togglePause()}
            aria-label={paused ? '播放' : '暂停'}
            title={paused ? '播放' : '暂停'}
          >
            {paused ? <Play size={15} fill="currentColor" /> : <Pause size={15} fill="currentColor" />}
          </button>
          <button
            type="button"
            className="music-mini-btn"
            onClick={() => selectRelative(1)}
            aria-label="下一首"
            title="下一首"
          >
            <SkipForward size={15} />
          </button>
          <div
            className="music-mini-volume"
            onWheel={event => {
              event.preventDefault();
              event.stopPropagation();
              const delta = event.deltaY < 0 ? 5 : -5;
              const base = muted ? 0 : volume;
              changeVolume(Math.min(100, Math.max(0, base + delta)));
            }}
          >
            <button
              type="button"
              className="music-mini-btn"
              onClick={toggleMute}
              aria-label={muted || volume === 0 ? '取消静音' : '静音'}
              title={`音量 ${muted ? 0 : volume}%（点击静音，滚轮微调）`}
            >
              {muted || volume === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
            </button>
            <div className="music-mini-volume-popover" role="group" aria-label="调整音量">
              <span className="music-mini-volume-value">{muted ? 0 : volume}%</span>
              <input
                type="range"
                min={0}
                max={100}
                value={muted ? 0 : volume}
                aria-label="迷你播放器音量"
                onChange={event => changeVolume(Number(event.target.value))}
                style={{ '--range-progress': `${muted ? 0 : volume}%` } as CSSProperties}
              />
            </div>
          </div>
          {!compactCorner && (
            <button
              type="button"
              className="music-mini-btn"
              onClick={() => onExpand?.()}
              aria-label="展开播放器"
              title="展开全屏播放器"
            >
              <ChevronUp size={16} />
            </button>
          )}
          <button
            type="button"
            className="music-mini-btn is-close"
            onClick={() => void closePlayer()}
            aria-label="停止并关闭音频"
            title="停止播放并关闭"
          >
            <X size={15} />
          </button>
        </div>
      </aside>
    );
  }

  return (
    <div
      className={'music-player' + (isPlaying ? ' is-playing' : '') + (showLyrics ? ' is-lyric-mode' : ' is-cover-only') + (closing ? ' is-closing' : '')}
      aria-label="音乐播放器"
      onWheel={handleFullscreenWheel}
    >
      {artwork && <div className="music-player-bg" aria-hidden="true" style={{ backgroundImage: `url("${artwork}")` }} />}
      <div className="music-player-scrim" aria-hidden="true" />

      <header className="music-player-topbar">
        {captionTask && <button type="button" className="music-background-task" onClick={onOpenCaptionTask}>
          {transcribing && <LoaderCircle size={14} className="is-spinning" />}字幕后台任务
        </button>}
        <button className="music-back" onClick={() => { dismissMinHint(); void minimizePlayer(); }} aria-label="关闭播放器" title="收起到后台播放 (Esc)">
          <ChevronDown size={20} />
        </button>
      </header>

      {showMinHint && (
        <div className="music-wheel-hint is-fullscreen-hint" role="status">
          <WheelMouseIcon direction="down" />
          <span>空白处向下滚轮，收起到后台播放</span>
          <button type="button" className="music-wheel-hint-close" onClick={dismissMinHint} aria-label="关闭提示">
            <X size={13} />
          </button>
        </div>
      )}

      <div className="music-player-layout">
        <main className="music-player-main">
          <div className="music-stage">
            <div className="music-cover-column">
              <div className="music-vinyl-wrap">
                <div className="music-vinyl-record" aria-hidden="true">
                  <div className="music-vinyl-grooves" />
                  <div className="music-vinyl-label" />
                </div>
                <div className={'music-art' + (artwork ? ' has-artwork' : ' is-placeholder')}>
                  {artwork ? (
                    <img src={artwork} alt={title + ' 封面'} onError={() => setArtwork(null)} />
                  ) : (
                    <div className="music-art-cover" aria-hidden="true">
                      <span className="music-art-initial">{coverInitial}</span>
                      <span className="music-art-note"><Music2 size={15} /><span>{extTag}</span></span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="music-lyric-column">
              <div className="music-now-copy">
                <div className="music-title-row">
                  <h1 title={title}>{title}</h1>
                  <span className="music-quality-tag">{video.audio_codec ? video.audio_codec.toUpperCase() : extTag}</span>
                </div>
                <div className="music-meta-bar">
                  <div className="music-meta-info">
                    <span>歌手：{artist}</span>
                    <span className="music-meta-dot" aria-hidden="true">·</span>
                    <span>{extTag}</span>
                    {duration > 0 && (
                      <>
                        <span className="music-meta-dot" aria-hidden="true">·</span>
                        <span>{formatTime(duration)}</span>
                      </>
                    )}
                  </div>

                  <div className="music-lyric-tools" ref={captionMenuRef}>
                    {captionEditing && (
                      <div className="music-caption-formats" role="tablist" aria-label="字幕格式">
                        <button
                          role="tab"
                          aria-selected={captionFormat === 'lrc'}
                          disabled={batchTranscribing}
                          onClick={() => { setCaptionFormat('lrc'); setCaptionDraft(captionData?.lrc ?? ''); }}
                        >LRC</button>
                        <button
                          role="tab"
                          aria-selected={captionFormat === 'srt'}
                          disabled={batchTranscribing}
                          onClick={() => { setCaptionFormat('srt'); setCaptionDraft(captionData?.srt ?? ''); }}
                        >SRT</button>
                      </div>
                    )}
                    {captionEditing ? (
                      <>
                        <button className="music-caption-btn" onClick={() => setCaptionEditing(false)}>取消</button>
                        <button className="music-caption-btn is-primary" onClick={() => void saveCaptionEdits()}>
                          <Save size={13} /><span>保存</span>
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          className={'music-caption-menu-trigger' + (captionMenuOpen ? ' is-active' : '')}
                          onClick={() => setCaptionMenuOpen(open => !open)}
                          aria-expanded={captionMenuOpen}
                          aria-label="歌词与识别选项"
                          title="歌词设置与更多操作"
                        >
                          <MoreHorizontal size={17} />
                        </button>

                        {captionMenuOpen && (
                          <div className="music-caption-popover" role="menu">
                            <div className="music-popover-section">
                              <button className="music-popover-item" disabled={captionSubmitting || captionTask?.status === 'canceling'} onClick={() => void submitCaptionTask('single')}>
                                <Sparkles size={14} />
                                <span>{isAudioCaptionTaskActive(captionTask) ? '将当前音频追加到队列' : captionLines.length ? '后台重新识别歌词' : '后台识别当前音频'}</span>
                              </button>
                              <button className="music-popover-item" disabled={captionSubmitting} onClick={openEditor}>
                                <Pencil size={14} />
                                <span>手动编辑 / 粘贴文本</span>
                              </button>
                              <button
                                className="music-popover-item"
                                disabled={captionSubmitting || captionTask?.status === 'canceling' || captionBatchTracks.length === 0}
                                onClick={() => void submitCaptionTask('batch')}
                              >
                                <ListMusic size={14} />
                                <span>{isAudioCaptionTaskActive(captionTask) ? `追加当前列表到队列（${captionBatchTracks.length} 首）` : `快速批量识别当前列表（${captionBatchTracks.length} 首）`}</span>
                              </button>
                              {onOpenCaptionWorkbench && (
                                <button
                                  className="music-popover-item"
                                  onClick={() => {
                                    setCaptionMenuOpen(false);
                                    void minimizePlayer();
                                    onOpenCaptionWorkbench();
                                  }}
                                >
                                  <AudioLines size={14} />
                                  <span>打开音频转文字工作台</span>
                                </button>
                              )}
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
                              {selectedCaptionText.trim() && (
                                <p className="music-popover-hint">当前来源：{captionModelLabel}</p>
                              )}
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
                {message && <div className="music-status" role="status">{message}</div>}
              </div>

              {showLyrics && (
                <section className="music-lyric-stage" aria-label="歌词与字幕">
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
                              ? <button className="music-progress-cancel" disabled={captionTask.status === 'canceling'} onClick={cancelCaptionWork}>停止</button>
                              : <button className="music-progress-cancel" onClick={() => void api.dismissAudioCaptionTask(captionTask.id)} aria-label="清除字幕任务结果"><X size={13} /></button>}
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
                          <button type="button" className="music-status-dismiss" onClick={() => setCaptionStatus('')} aria-label="关闭提示">
                            <X size={13} />
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </section>
              )}
            </div>
          </div>

          <div className="music-player-dock">
            <div className="music-seek-bar">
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
            </div>

            <footer className="music-player-footer">
              <div className="music-dock-left">
                <span className="music-time-pair">
                  <strong>{formatTime(position)}</strong>
                  <span> / {duration ? formatTime(duration) : 'LIVE'}</span>
                </span>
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
                </div>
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
                  <SkipBack size={21} fill="currentColor" />
                </button>
                <button
                  className="music-main-play"
                  onClick={() => void api.togglePause()}
                  disabled={!ready}
                  title={paused ? '播放 (空格)' : '暂停 (空格)'}
                  aria-label={paused ? '播放' : '暂停'}
                >
                  {paused ? <Play size={21} fill="currentColor" /> : <Pause size={21} fill="currentColor" />}
                </button>
                <button className="music-icon-btn music-secondary" onClick={() => selectRelative(1)} title="下一首" aria-label="下一首">
                  <SkipForward size={21} fill="currentColor" />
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
                    <span>{sleepRemaining ? formatTime(sleepRemaining) : '定时'}</span>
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

                <button
                  className={'music-queue-trigger' + (queueOpen ? ' is-active' : '')}
                  onClick={() => setQueueOpen(open => !open)}
                  title="播放队列"
                  aria-label="播放队列"
                  aria-expanded={queueOpen}
                >
                  <ListMusic size={17} />
                  <span>{orderedPlaylist.length}</span>
                </button>
              </div>
            </footer>
          </div>
        </main>

        {queueMounted && (
          <aside className={'music-queue' + (queueOpen ? ' is-open' : ' is-closing')} aria-label="播放队列">
            <div className="music-queue-heading">
              <div>
                <strong>播放队列</strong>
                <span>当前目录 · 共 {orderedPlaylist.length} 首</span>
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
