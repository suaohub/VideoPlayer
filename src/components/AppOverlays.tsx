import { lazy, Suspense } from 'react';
import { api } from '../api';
import type { AudioCaptionTask, Theme, Video } from '../types';
import type { FeedbackTone } from './AppFeedback';
import { AudioCaptionTaskPanel } from './AudioCaptionTaskPanel';
import type { BlindBoxModalProps } from './BlindBoxModal';
import type { CommandPaletteProps } from './CommandPalette';
import { ErrorBoundary } from './ErrorBoundary';
import type { SettingsModalProps } from './SettingsModal';
import { VideoMergeTaskPanel, type MergeTaskGroup } from './VideoMergeTaskPanel';

const BlindBoxModal = lazy(() => import('./BlindBoxModal').then((m) => ({ default: m.BlindBoxModal })));
const SettingsModal = lazy(() => import('./SettingsModal').then((m) => ({ default: m.SettingsModal })));
const CommandPalette = lazy(() => import('./CommandPalette').then((m) => ({ default: m.CommandPalette })));
const MusicPlayer = lazy(() => import('./MusicPlayer').then((m) => ({ default: m.MusicPlayer })));
const TextReader = lazy(() => import('./TextReader').then((m) => ({ default: m.TextReader })));
const ComicReader = lazy(() => import('./ComicReader').then((m) => ({ default: m.ComicReader })));
const ShortsFeed = lazy(() => import('./ShortsFeed').then((m) => ({ default: m.ShortsFeed })));

export interface AppOverlaysProps {
  theme: Theme;
  playingAudio: Video | null;
  audioPlaylistSnapshot: Video[];
  audioMinimized: boolean;
  batchSelectionMode: boolean;
  stampMode: boolean;
  onSelectAudioTrack: (video: Video) => void;
  onMinimizeAudio: () => void;
  onExpandAudio: () => void;
  onCloseAudio: () => void;
  audioCaptionTask: AudioCaptionTask | null;
  captionTaskOpen: boolean;
  onOpenCaptionTask: () => void;
  onCloseCaptionTask: () => void;
  onOpenAudioCaptionWorkbench: (folderId?: number | null) => void;
  mergeTaskOpen: boolean;
  mergeTaskGroups: MergeTaskGroup[];
  mergeProgress: number | null;
  mergeBusy: boolean;
  mergeCancelling: boolean;
  mergeCleanupId: number | null;
  onCloseMergeTask: () => void;
  onCancelMergeTask: () => void;
  onRetryMergeTask: (groupId?: number) => void;
  onClearFinishedMergeTasks: () => void;
  onMarkMergeSources: (group: MergeTaskGroup) => void;
  readingText: Video | null;
  onCloseText: () => void;
  readingComic: Video | null;
  comicPlaylist?: Video[];
  onSelectComic?: (comic: Video) => void;
  onCloseComic: () => void;
  feedVideos: Video[] | null;
  onCloseFeed: () => void;
  onCaptureWallpaper: (dataUrl: string) => void;
  settingsOpen: boolean;
  settingsProps: SettingsModalProps;
  commandPaletteProps?: CommandPaletteProps;
  blindBoxProps?: BlindBoxModalProps;
  notify: (message: string, tone?: FeedbackTone) => void;
}

// 统一承载全局浮层：音乐播放器、小说/漫画阅读器、竖屏刷片、任务面板与设置弹窗。
export function AppOverlays({
  theme,
  playingAudio,
  audioPlaylistSnapshot,
  audioMinimized,
  batchSelectionMode,
  stampMode,
  onSelectAudioTrack,
  onMinimizeAudio,
  onExpandAudio,
  onCloseAudio,
  audioCaptionTask,
  captionTaskOpen,
  onOpenCaptionTask,
  onCloseCaptionTask,
  onOpenAudioCaptionWorkbench,
  mergeTaskOpen,
  mergeTaskGroups,
  mergeProgress,
  mergeBusy,
  mergeCancelling,
  mergeCleanupId,
  onCloseMergeTask,
  onCancelMergeTask,
  onRetryMergeTask,
  onClearFinishedMergeTasks,
  onMarkMergeSources,
  readingText,
  onCloseText,
  readingComic,
  comicPlaylist,
  onSelectComic,
  onCloseComic,
  feedVideos,
  onCloseFeed,
  onCaptureWallpaper,
  settingsOpen,
  settingsProps,
  commandPaletteProps,
  blindBoxProps,
  notify,
}: AppOverlaysProps) {
  return (
    <Suspense fallback={null}>
      {playingAudio && (
        <ErrorBoundary scope="panel" title="音乐播放器出现异常" onReset={onCloseAudio}>
          <MusicPlayer
            video={playingAudio}
            captionTask={audioCaptionTask}
            onOpenCaptionTask={onOpenCaptionTask}
            onOpenCaptionWorkbench={() => onOpenAudioCaptionWorkbench(playingAudio.folder_id ?? null)}
            playlist={audioPlaylistSnapshot}
            minimized={audioMinimized}
            compactCorner={Boolean(readingText || readingComic)}
            liftAboveBar={batchSelectionMode || stampMode}
            onMinimize={onMinimizeAudio}
            onExpand={onExpandAudio}
            onSelectTrack={onSelectAudioTrack}
            onClose={onCloseAudio}
          />
        </ErrorBoundary>
      )}

      {audioCaptionTask && captionTaskOpen && (
        <AudioCaptionTaskPanel
          task={audioCaptionTask}
          onClose={onCloseCaptionTask}
          onCancel={() => { void api.cancelAudioCaptionTask(audioCaptionTask.id); }}
          onDismiss={() => { void api.dismissAudioCaptionTask(audioCaptionTask.id); }}
          onRetry={(trackPaths) => { void api.retryAudioCaptionTask(audioCaptionTask.id, trackPaths); }}
          onRemoveItem={(trackPath) => { void api.removeAudioCaptionTaskItem(audioCaptionTask.id, trackPath); }}
          onOpenWorkbench={() => { onCloseCaptionTask(); onOpenAudioCaptionWorkbench(null); }}
          onReveal={(path) => { void window.electronAPI?.openVideoDirectory(path); }}
        />
      )}

      {mergeTaskOpen && (
        <VideoMergeTaskPanel
          groups={mergeTaskGroups}
          progress={mergeProgress}
          busy={mergeBusy}
          onClose={onCloseMergeTask}
          cancelling={mergeCancelling}
          onCancel={onCancelMergeTask}
          onRetry={onRetryMergeTask}
          onClear={onClearFinishedMergeTasks}
          cleanupId={mergeCleanupId}
          onMarkSources={onMarkMergeSources}
          onReveal={(path) => { void window.electronAPI?.openVideoDirectory(path); }}
          onPlay={(path) => {
            void api.playVideo(path, { alertOnError: false, playlistPaths: [path] }).then((result) => {
              if (!result.success) notify(result.error ?? '无法播放合并成品', 'warning');
            }).catch((error) => notify(String(error), 'warning'));
          }}
        />
      )}

      {readingText && (
        <ErrorBoundary scope="panel" title="文本阅读器出现异常" onReset={onCloseText}>
          <TextReader
            video={readingText}
            appTheme={theme}
            onClose={onCloseText}
          />
        </ErrorBoundary>
      )}

      {readingComic && (
        <ErrorBoundary scope="panel" title="漫画阅读器出现异常" onReset={onCloseComic}>
          <ComicReader
            video={readingComic}
            playlist={comicPlaylist}
            onSelectComic={onSelectComic}
            onClose={onCloseComic}
          />
        </ErrorBoundary>
      )}

      {feedVideos && (
        <ShortsFeed
          videos={feedVideos}
          onClose={onCloseFeed}
          onCaptureWallpaper={onCaptureWallpaper}
        />
      )}

      {settingsOpen && (
        <SettingsModal {...settingsProps} />
      )}

      {commandPaletteProps?.open && (
        <CommandPalette {...commandPaletteProps} />
      )}

      {blindBoxProps?.open && (
        <BlindBoxModal {...blindBoxProps} />
      )}
    </Suspense>
  );
}
