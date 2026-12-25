import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LibraryToolbar } from '../src/components/LibraryToolbar';
import type { LibraryViewMode, MediaType, SortBy, SortDir } from '../src/types';
import '../src/themes.css';

// Use synthetic state and the production toolbar/styles, without opening a library.
function Fixture() {
  const [width, setWidth] = useState(1440);
  const [mediaType, setMediaType] = useState<MediaType>('all');
  const [sortBy, setSortBy] = useState<SortBy>('added');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [showFavorited, setShowFavorited] = useState(false);
  const [viewMode, setViewMode] = useState<LibraryViewMode>('grid');
  const [showFavoritedInList, setShowFavoritedInList] = useState(false);
  const [fixedLayoutMode, setFixedLayoutMode] = useState(false);
  const [cardSize, setCardSize] = useState(220);
  const [batchSelectionMode, setBatchSelectionMode] = useState(false);
  const [mergeSelectionMode, setMergeSelectionMode] = useState(false);
  const [action, setAction] = useState('');

  Object.assign(window, {
    toolbarFixture: {
      setWidth, setBatchSelectionMode, setMergeSelectionMode,
      state: { mediaType, sortBy, sortDir, showFavorited, viewMode, showFavoritedInList, fixedLayoutMode, cardSize, action },
    },
  });

  return <div style={{ display: 'flex', height: '100%', width: '100%' }}>
    <div style={{ flex: '1 1 0', minWidth: 0, borderRight: '1px solid var(--line-subtle)' }} />
    <main className="library-main" style={{ width, minWidth: 0, flex: '0 0 auto' }}>
      <div className="library-list-header">
        <LibraryToolbar
          showMediaTabs
          mediaType={mediaType} onMediaTypeChange={setMediaType}
          filteredCount={123456} videoCount={9876543} currentSizeLabel="123.45 TB"
          sortBy={sortBy} onSortByChange={setSortBy}
          sortDir={sortDir} onSortDirChange={setSortDir}
          showFavorited={showFavorited} onShowFavoritedChange={setShowFavorited} favoritedCount={123}
          viewMode={viewMode} onViewModeChange={setViewMode}
          onOpenFeed={() => setAction('feed')} onShuffle={() => setAction('shuffle')}
          onClearFilter={() => setAction('clear')}
          showFavoritedInList={showFavoritedInList} onShowFavoritedInListChange={setShowFavoritedInList}
          fixedLayoutMode={fixedLayoutMode} onFixedLayoutModeChange={setFixedLayoutMode}
          cardSize={cardSize} onCardSizeChange={setCardSize}
          batchActionAvailable batchSelectionMode={batchSelectionMode}
          onEnterBatchSelection={() => setAction('batch')}
          mergeActionAvailable mergeSelectionMode={mergeSelectionMode}
          onEnterMergeSelection={() => setAction('merge')}
        />
      </div>
    </main>
  </div>;
}

createRoot(document.getElementById('root')!).render(<Fixture />);
