import { app, ipcMain } from 'electron';
import { attachAudioCaptionFlags } from '../audioTranscription';
import {
  addVideosToCollection,
  createCollection,
  deleteCollection,
  getCollectionVideos,
  getVideoCollectionIds,
  listCollections,
  removeVideosFromCollection,
  renameCollection,
  reorderCollectionItems,
} from '../queries';
import type { IpcContext } from './context';

export function registerCollectionsIpc(_ctx: IpcContext): void {
  ipcMain.handle('list-collections', () => listCollections());

  ipcMain.handle('create-collection', (_event, name: string, description?: string) => {
    try {
      const collection = createCollection(name, description);
      return { success: true, collection };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('rename-collection', (_event, collectionId: number, name: string, description?: string) => {
    try {
      const collection = renameCollection(collectionId, name, description);
      return { success: true, collection };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('delete-collection', (_event, collectionId: number) => {
    try {
      const deleted = deleteCollection(collectionId);
      return { success: deleted };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('add-videos-to-collection', (_event, collectionId: number, videoIds: number[]) => {
    try {
      const result = addVideosToCollection(collectionId, videoIds);
      return { success: true, ...result };
    } catch (error) {
      return { success: false, addedCount: 0, itemCount: 0, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('remove-videos-from-collection', (_event, collectionId: number, videoIds: number[]) => {
    try {
      const result = removeVideosFromCollection(collectionId, videoIds);
      return { success: true, ...result };
    } catch (error) {
      return { success: false, removedCount: 0, itemCount: 0, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('get-collection-videos', (_event, collectionId: number, search?: string) => {
    return attachAudioCaptionFlags(app.getPath('userData'), getCollectionVideos(collectionId, search));
  });

  ipcMain.handle('get-video-collection-ids', (_event, videoId: number) => {
    return getVideoCollectionIds(videoId);
  });

  ipcMain.handle('reorder-collection-items', (_event, collectionId: number, orderedVideoIds: number[]) => {
    try {
      reorderCollectionItems(collectionId, orderedVideoIds);
      return { success: true };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
}
