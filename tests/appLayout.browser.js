(async () => {
  const pause = (ms = 120) => new Promise(resolve => setTimeout(resolve, ms));
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const wait = async (condition, message = 'Application did not render the expected page') => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (condition()) { await pause(350); return; }
      await pause(40);
    }
    throw new Error(message);
  };
  const click = async element => { assert(element, 'Missing navigation control'); element.click(); await pause(350); };
  const nav = label => [...document.querySelectorAll('.sidebar-nav-item')].find(button => button.querySelector('span')?.textContent === label);
  const noOverflow = selector => {
    const element = document.querySelector(selector);
    assert(element, `Missing ${selector}`);
    assert(element.scrollWidth <= element.clientWidth + 1,
      `${selector} overflows: ${element.scrollWidth} > ${element.clientWidth} at viewport ${innerWidth}`);
    return element;
  };
  const shell = () => {
    noOverflow('.library-workspace');
    const main = noOverflow('.library-main');
    assert(main.clientWidth >= 599 && main.getBoundingClientRect().right <= innerWidth + 1, 'Main pane is clipped');
    const header = noOverflow('.primary-toolbar-row');
    const rect = header.getBoundingClientRect();
    for (const element of header.querySelectorAll('button, .page-context, .search-field')) {
      if (!element.getClientRects().length || element.closest('[aria-hidden="true"]')) continue;
      const bounds = element.getBoundingClientRect();
      assert(bounds.left >= rect.left - 1 && bounds.right <= rect.right + 1, `Topbar control is clipped: ${element.className}`);
    }
  };
  const library = async () => {
    await click(nav('媒体库'));
    await wait(() => document.querySelector('.video-list-row'));
    shell();
    noOverflow('.library-content-toolbar');
    noOverflow('.video-list');
    const row = noOverflow('.video-list-row');
    assert(row.getBoundingClientRect().height === 78, 'Responsive list changed virtual row height');
    const right = row.getBoundingClientRect().right;
    for (const child of row.children) {
      if (!child.getClientRects().length) continue;
      assert(child.getBoundingClientRect().right <= right + 1, `List cell is clipped: ${child.className}`);
    }
    const bounds = document.querySelector('.library-main').getBoundingClientRect();
    assert(right <= bounds.right + 1, 'List is wider than its visible pane');
    await click(document.querySelector('[aria-label="网格视图"]'));
    await wait(() => document.querySelector('.video-grid-content:not(.video-grid-content-list) .video-card'));
    const grid = noOverflow('.video-grid-content');
    for (const card of grid.querySelectorAll('.video-card')) {
      assert(card.getBoundingClientRect().right <= grid.getBoundingClientRect().right + 1, 'Grid card escapes available content width');
    }
    await click(document.querySelector('[aria-label="列表视图"]'));
    await wait(() => document.querySelector('.video-list-row'));
  };
  const health = async () => {
    await click(document.querySelector('.sidebar-footer-health'));
    await wait(() => document.querySelector('.health-metric-card'));
    shell();
    noOverflow('.health-page');
    noOverflow('.health-header');
    for (const card of document.querySelectorAll('.health-issue-card, .health-metric-card')) {
      assert(card.scrollWidth <= card.clientWidth + 1, `Health card overflows: ${card.className}`);
    }
  };
  const analysis = async () => {
    const entry = nav('文件分析');
    assert(entry?.previousElementSibling === nav('收藏'), 'File analysis must follow favorites');
    await click(entry);
    await wait(() => document.querySelector('.analysis-tile') && document.querySelector('.analysis-page')?.getAttribute('aria-busy') === 'false');
    shell();
    for (const selector of ['.analysis-page', '.analysis-summary', '.analysis-controls', '.analysis-treemap']) noOverflow(selector);
    assert(!document.querySelector('.secondary-toolbar-row'), 'Analysis shows irrelevant overview shortcuts');
    const map = document.querySelector('.analysis-treemap').getBoundingClientRect();
    let area = 0;
    for (const tile of document.querySelectorAll('.analysis-tile')) { const rect = tile.getBoundingClientRect(); area += rect.width * rect.height; assert(rect.right <= map.right + 1 && rect.bottom <= map.bottom + 1, 'Tile escapes treemap'); }
    const canvas = document.querySelector('.analysis-treemap');
    assert(Math.abs(area - canvas.clientWidth * canvas.clientHeight) < canvas.clientWidth * 3, 'Treemap does not fill canvas');
    const sizes = [...document.querySelectorAll('.analysis-tile-size')].map(item => item.textContent);
    assert(sizes.some(value => value !== '0 B'), 'Analysis did not load library bytes');
    await click(document.querySelector('.analysis-tile'));
    await wait(() => document.querySelectorAll('.analysis-breadcrumb button').length === 2);
    assert(!document.querySelector('.analysis-up').disabled, 'Cannot navigate to parent folder');
    await click(document.querySelector('.analysis-tile'));
    await wait(() => document.querySelectorAll('.analysis-breadcrumb button').length === 3);
    const file = document.querySelector('.analysis-tile[aria-label^="查看文件"]');
    assert(file, 'Leaf folder does not show individual files');
    await click(file);
    assert(document.querySelector('.analysis-detail strong'), 'File selection has no detail');
    await click(document.querySelector('.analysis-breadcrumb button'));
    assert(document.querySelectorAll('.analysis-breadcrumb button').length === 1, 'Parent navigation failed');
    const audioTotal = [...document.querySelectorAll('.analysis-legend button')].find(button => button.textContent.includes('音频')).querySelector('b').textContent;
    await click([...document.querySelectorAll('.analysis-filters button')].find(button => button.textContent === '音频'));
    assert(document.querySelector('.analysis-total').textContent === audioTotal, 'Type filter did not recompute total');
    await click(document.querySelector('.analysis-filters button'));
    const input = document.querySelector('.analysis-search input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'no-such-folder-12345');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await pause();
    assert(!document.querySelector('.analysis-tile'), 'Search did not filter folders');
    await click(document.querySelector('.analysis-empty button'));
    await wait(() => document.querySelector('.analysis-tile'));
    await click(document.querySelector('.analysis-refresh'));
    await wait(() => document.querySelector('.analysis-page').getAttribute('aria-busy') === 'false');
    const app = document.querySelector('.app-shell');
    const wallpaper = app.dataset.wallpaperActive;
    app.dataset.wallpaperActive = 'true';
    const surface = getComputedStyle(document.querySelector('.analysis-tile')).backgroundColor;
    const alpha = Number(surface.match(/[0-9.]+/g)?.at(-1));
    assert((surface.startsWith('rgba') || surface.includes('/')) && alpha >= 0 && alpha < 1, 'Analysis cards do not respect wallpaper transparency: ' + surface);
    app.dataset.wallpaperActive = wallpaper;
    document.querySelector('.analysis-tile').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await pause();
    await click(document.querySelector('.analysis-detail [title="查看媒体"]'));
    await wait(() => document.querySelector('.library-list-header'));
    assert(nav('媒体库').classList.contains('is-active'), 'Folder media action did not open library');
  };
  const settings = async () => {
    await click(document.querySelector('.primary-toolbar-actions [title="设置"]'));
    await wait(() => document.querySelector('.settings-window'));
    const frame = document.querySelector('.settings-window').getBoundingClientRect();
    assert(frame.left >= 0 && frame.right <= innerWidth, 'Settings window escapes viewport');
    for (const button of document.querySelectorAll('.settings-nav-item')) {
      await click(button);
      const bounds = document.querySelector('.settings-window').getBoundingClientRect();
      assert(Math.abs(bounds.width - frame.width) < 1 && Math.abs(bounds.height - frame.height) < 1, 'Settings tabs change window dimensions');
      noOverflow('.settings-content');
    }
  };
  const closeSettings = () => click(document.querySelector('[aria-label="关闭设置"]'));
  const selectSettings = async label => {
    const button = [...document.querySelectorAll('.settings-nav-item')].find(item => item.querySelector('span')?.textContent === label);
    await click(button);
    document.querySelector('.settings-content').scrollTop = 0;
    await pause(100);
    noOverflow('.settings-content');
  };
  const setSettingsBlur = async value => {
    const range = document.querySelector('#settings-backdrop-blur');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(range, String(value));
    range.dispatchEvent(new Event('input', { bubbles: true }));
    await pause();
    assert(document.querySelector('output[for="settings-backdrop-blur"]').textContent === `${value}px`, 'Blur slider value does not update');
    const applied = getComputedStyle(document.querySelector('.settings-overlay')).backdropFilter;
    assert(applied === (Number(value) === 0 ? 'none' : `blur(${value}px)`), `Unexpected effective background blur: ${applied}`);
    assert(getComputedStyle(document.querySelector('.settings-window')).backdropFilter === 'none', 'The settings panel should not apply another blur');
  };
  await wait(() => document.querySelector('.overview-page') && document.querySelector('.library-sidebar')?.clientWidth === 359);
  Object.assign(window, { appLayoutCheck: {
    waitForResize: () => pause(250), library, health, analysis, settings, closeSettings, selectSettings, setSettingsBlur,
    themePalettes: async () => {
      await click(nav('概览'));
      await settings();
      await selectSettings('外观');
      const root = document.documentElement;
      const app = document.querySelector('.app-shell');
      const overview = document.querySelector('.overview-page');
      const hero = overview.querySelector('.overview-hero-feature, .overview-hero-empty');
      const cards = [...document.querySelectorAll('.theme-palette-card')];
      assert(cards.length === 12 && root.dataset.palette === 'classic', 'Missing palette options or default');
      const accents = new Set();
      for (const mode of ['day', 'night']) {
        await click(document.querySelector('.preferences-theme-card.is-' + mode));
        await wait(() => root.dataset.theme === mode);
        for (const card of cards.slice(1)) {
          const palette = card.dataset.palettePreview;
          await click(card);
          assert(root.dataset.theme === mode && root.dataset.palette === palette, 'Palette changed the theme mode');
          assert(card.getAttribute('aria-pressed') === 'true' && localStorage.getItem('setting:themePalette') === palette, 'Palette was not selected and saved');
          const accent = getComputedStyle(root).getPropertyValue('--accent').trim();
          assert(getComputedStyle(overview).getPropertyValue('--accent').trim() === accent, 'Overview uses a different accent');
          accents.add(accent);
          const scene = hero.querySelector('.theme-scene-' + palette) || document.querySelector('.theme-scene-fg-' + palette);
          assert(scene && getComputedStyle(scene).pointerEvents === 'none', 'Theme objects are missing or intercept media controls');
          noOverflow('.theme-palette-grid');
        }
      }
      assert(accents.size >= 12, 'Palettes should provide distinct day/night accents');
      app.dataset.wallpaperActive = 'true';
      assert(!getComputedStyle(hero).backgroundImage.includes('.webp'), 'Theme art overlays custom wallpaper');
      assert(!getComputedStyle(app, '::before').backgroundImage.includes('.webp'), 'Theme backdrop overlays custom wallpaper');
      app.dataset.wallpaperActive = 'false';
      await click(cards[0]);
      await click(document.querySelector('.preferences-theme-card.is-day'));
      await wait(() => root.dataset.theme === 'day');
      await closeSettings();
    },
    showThemeScene: async (mode, palette) => {
      await click(document.querySelector('.primary-toolbar-actions [title="设置"]'));
      await wait(() => document.querySelector('.settings-window'));
      await selectSettings('外观');
      await click(document.querySelector('.preferences-theme-card.is-' + mode));
      await click(document.querySelector('[data-palette-preview="' + palette + '"]'));
      await closeSettings();
      shell();
      noOverflow('.overview-featured-layout');
    },
    completedHealthTasks: async () => {
      await health();
      const metadata = { total: 2, completed: 2, failed: 0, active: 0, done: true, paused: false };
      const thumbnail = { batchId: 101, total: 2, done: 2, completed: 2, failed: 0, skipped: 0, active: 0, pending: 0, paused: false, boosted: false, finished: true };
      window.emitTestMetadata(metadata); window.emitTestThumbnails(thumbnail); await pause();
      assert(document.querySelectorAll('.health-metadata-progress').length === 2, 'Completed results should briefly remain visible');
      await pause(3300);
      assert(!document.querySelector('.health-metadata-progress'), 'Successful results did not auto-dismiss');
      window.emitTestMetadata(metadata); window.emitTestThumbnails({ ...thumbnail, batchId: 102 }); await pause(1200);
      window.emitTestMetadata({ ...metadata, completed: 0, active: 1, done: false });
      window.emitTestThumbnails({ ...thumbnail, batchId: 103, done: 0, completed: 0, active: 1, finished: false });
      await pause(2200);
      assert(document.querySelectorAll('.health-metadata-progress').length === 2, 'Old completion timer removed a new running task');
      assert(!document.querySelector('.health-progress-dismiss'), 'Running tasks should not have dismissal buttons');
      window.emitTestMetadata({ ...metadata, completed: 1, failed: 1 });
      window.emitTestThumbnails({ ...thumbnail, batchId: 103, completed: 1, failed: 1 }); await pause(3300);
      assert(document.querySelectorAll('.health-metadata-progress').length === 2, 'Failed results should remain available');
      await click(document.querySelector('[aria-label="收起编码信息任务结果"]'));
      await click(document.querySelector('[aria-label="收起缩略图任务结果"]'));
      assert(!document.querySelector('.health-metadata-progress'), 'Manual dismissal failed');
      assert(document.querySelector('#health-thumbnail-failures'), 'Dismissal removed failure logs');
    },
    clearPlaybackHistory: async () => {
      localStorage.setItem('playback:1', JSON.stringify({ path: '1', position: 30, duration: 100, last_played_at: Date.now(), completed: 0 }));
      localStorage.setItem('playback:orphan', JSON.stringify({ path: 'missing.mp4', position: 60, completed: 1 }));
      localStorage.setItem('setting:reader:pos:1', '99'); localStorage.setItem('setting:comic:pos:2', '10');
      const theme = localStorage.getItem('setting:theme');
      await click(nav('概览'));
      await settings(); await selectSettings('媒体库');
      const clear = () => [...document.querySelectorAll('.preferences-button')].find(button => button.textContent === '清除播放记录');
      await click(clear());
      await wait(() => document.querySelector('[role="alertdialog"]'));
      await click(document.querySelector('.app-dialog-button-secondary'));
      assert(localStorage.getItem('playback:1'), 'Cancelling history cleanup deleted records');
      await click(clear());
      await wait(() => document.querySelector('[role="alertdialog"]'));
      await click(document.querySelector('.app-dialog-button-primary'));
      await wait(() => !Object.keys(localStorage).some(key => key.startsWith('playback:')));
      assert(localStorage.getItem('setting:theme') === theme, 'History cleanup changed theme');
      assert(!localStorage.getItem('setting:reader:pos:1') && !localStorage.getItem('setting:comic:pos:2'), 'Reading positions were not cleared');
      assert(document.querySelector('.preferences-source-row'), 'History cleanup removed library sources');
      await closeSettings();
      await click(nav('概览'));
      assert(!document.querySelector('.overview-continue-card'), 'Continue watching was not refreshed');
    },
    overviewClickStability: async () => {
      localStorage.setItem('playback:1', JSON.stringify({ path: '1', position: 45, duration: 120, last_played_at: Date.now() - 60_000, completed: 0 }));
      await click(nav('媒体库'));
      await click(nav('概览'));
      await wait(() => document.querySelector('.overview-continue-card') && document.querySelector('.overview-poster-grid-card'));
      await pause(650);
      const page = document.querySelector('.overview-page');
      assert(page, 'Overview page missing');
      let sawOverviewLoading = false;
      const observer = new MutationObserver(() => {
        if (page.querySelector('.overview-loading')) sawOverviewLoading = true;
      });
      observer.observe(page, { childList: true, subtree: true });
      const trackedSelectors = ['.app-topbar', '.overview-featured-layout', '#overview-continue', '.overview-library-strip', '#overview-recent'];
      const measure = () => trackedSelectors.map((selector) => {
        const el = document.querySelector(selector);
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        return { selector, top: Math.round(rect.top), height: Math.round(rect.height) };
      });
      const clickTargets = ['.overview-hero-feature', '.overview-pick-card', '.overview-continue-card', '.overview-poster-grid-card'];
      try {
        for (const selector of clickTargets) {
          const target = page.querySelector(selector);
          assert(target, `Missing overview click target: ${selector}`);
          const baseline = measure();
          let maxDrift = 0;
          let driftedSelector = '';
          let sampling = true;
          const tick = () => {
            const current = measure();
            for (let i = 0; i < baseline.length; i += 1) {
              if (!baseline[i] || !current[i]) continue;
              const drift = Math.max(Math.abs(current[i].top - baseline[i].top), Math.abs(current[i].height - baseline[i].height));
              if (drift > maxDrift) {
                maxDrift = drift;
                driftedSelector = baseline[i].selector;
              }
            }
            if (sampling) requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
          target.click();
          await pause(260);
          sampling = false;
          assert(!sawOverviewLoading, `Clicking ${selector} flashed .overview-loading`);
          assert(maxDrift <= 1, `Clicking ${selector} shifted ${driftedSelector} by ${maxDrift}px`);
        }
      } finally {
        observer.disconnect();
      }
      localStorage.removeItem('playback:1');
    },
    overviewWallpaper: async () => {
      await click(nav('概览'));
      await wait(() => document.querySelector('.overview-page'));
      await settings();
      await selectSettings('外观');
      const option = [...document.querySelectorAll('.preferences-transparency-option')].find(item => item.textContent.includes('概览海报背景'));
      assert(option, 'Overview wallpaper scope is missing');
      const checkbox = option.querySelector('input');
      assert(checkbox.checked, 'Old preferences should enable overview wallpaper by default');
      const app = document.querySelector('.app-shell');
      const originalWallpaper = app.dataset.wallpaperActive;
      const originalContent = app.dataset.transparencyContent;
      app.dataset.wallpaperActive = 'true';
      app.dataset.transparencyContent = 'off';
      const alpha = color => color === 'transparent' || color === 'rgba(0, 0, 0, 0)' || /(?:,|\/)\s*0?\.\d+\s*\)$/.test(color);
      for (const theme of ['day', 'night']) {
        await click(document.querySelector('.preferences-theme-card.is-' + theme));
        app.dataset.wallpaperActive = 'true';
        app.dataset.transparencyContent = 'off';
        assert(getComputedStyle(document.querySelector('.overview-page')).backgroundColor === 'rgba(0, 0, 0, 0)', theme + ' overview still blocks wallpaper');
        assert(getComputedStyle(document.querySelector('.library-main')).backgroundColor === 'rgba(0, 0, 0, 0)', 'Library background hides independent overview scope');
        assert(alpha(getComputedStyle(document.querySelector('.overview-hero-feature, .overview-hero-empty')).backgroundColor), theme + ' hero is opaque');
        await click(checkbox);
        assert(app.dataset.transparencyOverview === 'off', 'Overview scope does not turn off');
        assert(getComputedStyle(document.querySelector('.overview-page')).backgroundColor !== 'rgba(0, 0, 0, 0)', 'Disabled overview should restore theme surface');
        assert(JSON.parse(localStorage.getItem('setting:transparencyAreas')).overview === false, 'Overview scope is not persisted');
        await click(checkbox);
      }
      await click(document.querySelector('.preferences-theme-card.is-day'));
      app.dataset.wallpaperActive = originalWallpaper;
      app.dataset.transparencyContent = originalContent;
      await closeSettings();
    },
    settingsInteractions: async () => {
      await settings();
      const frame = document.querySelector('.settings-window').getBoundingClientRect();
      const nav = document.querySelector('.settings-nav').getBoundingClientRect();
      await selectSettings('媒体库');
      await wait(() => document.querySelector('.preferences-source-row'), 'Imported source list is missing');
      const toggle = document.querySelector('.preferences-switch');
      const checked = toggle.getAttribute('aria-checked');
      await click(toggle);
      assert(toggle.getAttribute('aria-checked') !== checked, 'Quick category switch no longer changes state');
      await click(toggle);
      await selectSettings('视频整理');
      const search = document.querySelector('[aria-label="搜索整理分类"]');
      const searchCategories = async query => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, query);
        search.dispatchEvent(new Event('input', { bubbles: true }));
        await pause();
        noOverflow('.organize-category-filter');
        return [...document.querySelectorAll('.settings-category-name')].map(item => item.textContent);
      };
      assert((await searchCategories('纪录教程')).join() === '纪录与教程', 'Category search does not match non-adjacent characters');
      assert(document.querySelector('.organize-category-search-count').textContent === '匹配 1 / 2', 'Category result count is incorrect');
      assert((await searchCategories('  电影   待看  ')).join() === '待看电影', 'Multiple category keywords are not combined');
      assert((await searchCategories('没有这个分类')).length === 0 && document.querySelector('.organize-category-empty'), 'Missing category has no empty state');
      await click(document.querySelector('[aria-label="清空分类搜索"]'));
      assert(document.querySelectorAll('.settings-category-name').length === 2 && document.activeElement === search, 'Clear search does not restore the category list and input focus');
      await searchCategories('纪录');
      search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await pause();
      assert(document.querySelector('.settings-window') && search.value === '' && document.querySelectorAll('.settings-category-name').length === 2, 'Escape should clear the category query before closing settings');
      assert((await searchCategories('   ')).length === 2, 'Whitespace should show every category');
      await searchCategories('');
      await selectSettings('隐藏目录');
      assert(document.querySelector('.preferences-hidden-empty'), 'Empty hidden-folder state is missing');
      await click(document.querySelector('.settings-panel-hidden .preferences-heading .preferences-button'));
      const picker = document.querySelector('#settings-hidden-folder');
      assert(picker && picker.options.length > 1, 'Hidden-folder picker has no imported directories');
      picker.value = picker.options[1].value;
      picker.dispatchEvent(new Event('change', { bubbles: true }));
      await pause();
      assert(!document.querySelector('.preferences-folder-picker button').disabled, 'Selected directory cannot be hidden');
      await selectSettings('外观');
      await click(document.querySelector('.preferences-theme-card.is-night'));
      await wait(() => document.documentElement.dataset.theme === 'night');
      assert(document.querySelector('.preferences-theme-card.is-night').getAttribute('aria-pressed') === 'true', 'Night theme preview is not selected');
      await click(document.querySelector('.preferences-theme-card.is-day'));
      await wait(() => document.documentElement.dataset.theme === 'day');
      const originalBlur = document.querySelector('#settings-backdrop-blur').value;
      await setSettingsBlur(0);
      await setSettingsBlur(30);
      await setSettingsBlur(originalBlur);
      const scope = document.querySelector('.preferences-transparency-option input');
      const initial = scope.checked;
      await click(scope);
      assert(scope.checked !== initial && scope.closest('label').classList.contains('is-selected') === scope.checked, 'Transparency scope does not update');
      await click(scope);
      await click(document.querySelector('.preferences-help summary'));
      assert(document.querySelector('.preferences-help').open, 'Keyboard shortcut guide does not expand');
      noOverflow('.settings-content');
      for (const selector of ['.settings-window', '.settings-nav']) {
        const expected = selector === '.settings-window' ? frame : nav;
        const current = document.querySelector(selector).getBoundingClientRect();
        assert(Math.abs(current.width - expected.width) < 1 && Math.abs(current.height - expected.height) < 1, `${selector} resized during content interactions`);
      }
      await closeSettings();
    },
    allPages: async () => {
      await click(nav('概览'));
      await wait(() => document.querySelector('.overview-page'));
      shell();
      noOverflow('.overview-page');
      await library();
      await analysis();
      await health();
      await settings();
      await closeSettings();
      return 'overview, list, analysis grid and navigation, toolbar, health and settings fit';
    },
    musicPlayer: async () => {
      await click(nav('媒体库'));
      await click([...document.querySelectorAll('.media-tab, .sidebar-media-tab')].find(button => button.textContent.includes('音频')));
      await wait(() => document.querySelector('.video-card, .video-list-row'), 'Audio library is empty');
      await click(document.querySelector('.video-card, .video-list-row'));
      await wait(() => document.querySelector('.music-player-layout'), 'Music player did not open');
      assert(document.querySelector('[aria-label="上一首"]') && document.querySelector('[aria-label="下一首"]'), 'Track navigation is missing');
      assert(document.querySelector('[aria-label="播放速度"]') && document.querySelector('[aria-label="睡眠定时"]'), 'Music utility controls are missing');
      await click(document.querySelector('[aria-label="播放速度"]'));
      await click([...document.querySelectorAll('[role="menuitemradio"]')].find(item => item.textContent === '1.25×'));
      assert(document.querySelector('[aria-label="播放速度"]').textContent.includes('1.25'), 'Playback speed menu did not work');
      document.querySelector('[aria-label="播放速度"]').focus();
      assert(getComputedStyle(document.querySelector('[aria-label="播放速度"]')).outlineStyle === 'none', 'Music controls still have focus outlines');
      await click(document.querySelector('[aria-label="播放队列"]'));
      await wait(() => document.querySelector('.music-queue-track-copy'), 'Music queue is empty');
      assert(document.querySelector('.music-queue'), 'Queue panel did not open');
      const firstTitle = document.querySelector('.music-now-copy h1').textContent;
      window.emitTestAudioEnded();
      await pause(500);
      assert(document.querySelector('.music-now-copy h1').textContent !== firstTitle, 'EOF did not advance the queue');
      await click(document.querySelector('[aria-label="不循环"]'));
      await click(document.querySelector('[aria-label="列表循环"]'));
      const repeatTitle = document.querySelector('.music-now-copy h1').textContent;
      window.emitTestAudioEnded();
      await pause(500);
      assert(document.querySelector('.music-now-copy h1').textContent === repeatTitle, 'Single repeat advanced the queue');
      await click(document.querySelector('.music-queue-track:not(.is-current)'));
      await wait(() => document.querySelector('.music-now-copy h1'));
      await click(document.querySelector('[aria-label="随机播放"]'));
      assert(document.querySelector('[aria-label="随机播放"]').getAttribute('aria-pressed') === 'true', 'Shuffle did not turn on');
      noOverflow('.music-player-layout');
    },
    textReader: async () => {
      await click(nav('媒体库'));
      await click([...document.querySelectorAll('.media-tab, .sidebar-media-tab')].find(button => button.textContent.includes('小说')));
      await wait(() => document.querySelector('.video-card, .video-list-row'), 'Text library is empty');
      await click(document.querySelector('.video-card, .video-list-row'));
      await wait(() => document.querySelector('.text-reader:not(.reader-loading)'), 'Text reader did not open');
      await wait(() => document.querySelector('.reader-para-chapter'));
      await click(document.querySelector('[title="添加或移除当前位置书签"]'));
      await click(document.querySelector('.reader-topbar > .reader-icon-btn'));
      await click([...document.querySelectorAll('.reader-toc-tabs button')].find(button => button.textContent.includes('书签')));
      assert(document.querySelector('.reader-bookmark-row'), 'Reader bookmark was not saved');
      await click(document.querySelector('.reader-bookmark-remove'));
      assert(!document.querySelector('.reader-bookmark-row'), 'Reader bookmark was not removed');
      await click(document.querySelector('.reader-toc-mask'));
      await click(document.querySelector('[title="查找正文"]'));
      assert(document.querySelector('[aria-label="查找正文"]'), 'Reader search field did not open');
      assert(document.querySelector('[aria-label="阅读进度"]'), 'Reader progress navigation is missing');
      const search = document.querySelector('[aria-label="查找正文"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, '章');
      search.dispatchEvent(new Event('input', { bubbles: true }));
      await pause();
      search.focus();
      assert(getComputedStyle(search).outlineStyle === 'none' && getComputedStyle(search).boxShadow === 'none', 'Search still has a nested focus border');
      assert(document.querySelectorAll('.reader-search-result').length === 3, 'Search result snippets are missing');
      await click(document.querySelector('[title="下一个结果"]'));
      const firstResult = document.querySelector('.reader-search > span').textContent;
      await click(document.querySelector('[title="下一个结果"]'));
      assert(document.querySelector('.reader-search > span').textContent !== firstResult, 'Search did not advance to the next match');
      assert(document.querySelector('.reader-search-highlight'), 'Search did not highlight matched text');
      await click(document.querySelectorAll('.reader-search-result')[2]);
      const hit = document.querySelector('.reader-search-highlight').getBoundingClientRect();
      const clip = document.querySelector('.reader-clip').getBoundingClientRect();
      assert(hit.left >= clip.left - 2 && hit.right <= clip.right + 2 && hit.top >= clip.top - 2 && hit.bottom <= clip.bottom + 2, 'Matched text did not enter the visible page');
      search.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', bubbles: true }));
      assert(!document.fullscreenElement, 'Typing in search triggered fullscreen');
      await click(document.querySelector('[title="关闭正文搜索"]'));
      const singlePageButton = document.querySelector('[title="单页（点击切换双页）"]');
      if (singlePageButton) {
        await click(singlePageButton);
        await pause();
        const columns = document.querySelector('.reader-columns-double');
        assert(columns, 'Double-page layout did not activate');
        assert(parseFloat(getComputedStyle(columns).columnGap) >= 28, 'Double-page layout did not add a center gutter');
        assert(Number(document.querySelector('.reader-footer-page').textContent.split('/')[1]?.split(' ')[0]) >= 1, 'Double-page count was invalid');
        await click(document.querySelector('[title="双页（点击切换单页）"]'));
      }
      noOverflow('.reader-topbar');
    },
    comicReader: async () => {
      await click(nav('媒体库'));
      await click([...document.querySelectorAll('.media-tab, .sidebar-media-tab')].find(button => button.textContent.includes('漫画')));
      await wait(() => document.querySelector('.video-card, .video-list-row'));
      await click(document.querySelector('.video-card, .video-list-row'));
      await wait(() => document.querySelectorAll('.comic-chapter').length === 3, 'Chapter directory did not load');
      await click(document.querySelector('[title="单页阅读"]'));
      await click(document.querySelectorAll('.comic-chapter')[0]);
      for (let index = 0; index < 4; index++) await click(document.querySelector('[aria-label="下一张"]'));
      assert(document.querySelector('.comic-chapter.active strong').textContent.includes('第二章'), 'Next image did not cross into next chapter');
      await click(document.querySelector('[aria-label="上一张"]'));
      assert(document.querySelector('.comic-chapter.active strong').textContent.includes('第一章'), 'Previous image did not cross into previous chapter');
      await click(document.querySelector('[title="双页阅读"]'));
      await click(document.querySelectorAll('.comic-chapter')[1]);
      assert(document.querySelectorAll('.comic-pages .comic-page').length === 2, 'Double-page mode did not render two images');
      const rtlBtn = document.querySelector('[title*="从右到左"]');
      const coverBtn = document.querySelector('[title*="封面单页"]');
      assert(rtlBtn && coverBtn, 'Double-page RTL and cover-offset controls are missing');
      await click(rtlBtn);
      assert(document.querySelector('.comic-viewport.comic-rtl'), 'Manga RTL direction did not activate');
      await click(coverBtn);
      assert(document.querySelectorAll('.comic-pages .comic-page').length === 1, 'Cover-offset mode did not isolate the first cover page');
      await click(document.querySelector('[aria-label="下一张"]'));
      assert(document.querySelectorAll('.comic-pages .comic-page').length === 2, 'Next spread after solo cover did not align two pages');
      noOverflow('.comic-topbar');
      await click(document.querySelector('[aria-label="沉浸阅读"]'));
      assert(document.querySelector('.comic-reader.is-immersive'), 'Comic immersive mode did not activate');
      await click(document.querySelector('.comic-immersive-restore'));
      assert(!document.querySelector('.comic-reader.is-immersive'), 'Comic immersive mode did not restore');
      await click(document.querySelector('[title*="封面单独显示"]'));
      await click(document.querySelector('[title*="当前：日漫"]'));
      await click(document.querySelector('[title="连续滚动阅读"]'));
      assert(document.querySelector('.comic-mode-scroll'), 'Continuous reading mode did not activate');
      await click(document.querySelector('[aria-label="下一张"]'));
      const savedChapter = document.querySelector('.comic-chapter.active strong').textContent;
      const savedPage = document.querySelector('[aria-label="本章图片进度"]').value;
      await click(document.querySelector('[aria-label="关闭图片阅读器"]'));
      await click(document.querySelector('.video-card, .video-list-row'));
      await wait(() => document.querySelector('.comic-chapter.active'));
      assert(document.querySelector('.comic-chapter.active strong').textContent === savedChapter, 'Chapter position did not restore');
      assert(document.querySelector('[aria-label="本章图片进度"]').value === savedPage, 'Image position did not restore');
      noOverflow('.comic-topbar');
      noOverflow('.comic-footer');
    },
    closeComicReader: async () => {
      await click(document.querySelector('[aria-label="关闭图片阅读器"]'));
      await wait(() => !document.querySelector('.comic-reader'));
    },
    closeMusicPlayer: async () => {
      await click(document.querySelector('[aria-label="关闭播放器"]'));
      await wait(() => !document.querySelector('.music-player'));
      const stopMini = document.querySelector('[aria-label="停止并关闭音频"]');
      if (stopMini) {
        await click(stopMini);
        await wait(() => !document.querySelector('[aria-label="停止并关闭音频"]'));
      }
    },
    closeTextReader: async () => {
      await click(document.querySelector('[title="关闭 (Esc)"]'));
      await wait(() => !document.querySelector('.text-reader'));
    },
    collapsedSidebar: async () => {
      await click([...document.querySelectorAll('.library-batch-button')]
        .find(button => button.title === '批量整理当前列表中的媒体'));
      await wait(() => document.querySelector('.video-list-row.is-selection-mode'));
      noOverflow('.video-list-row.is-selection-mode');
      await click(document.querySelector('.primary-toolbar-row [aria-label="收起侧栏"]'));
      assert(!document.querySelector('.library-sidebar'), 'Sidebar did not collapse');
      shell();
      await click(document.querySelector('.primary-toolbar-row [aria-label="展开侧栏"]'));
      shell();
      noOverflow('.video-list-row.is-selection-mode');
    },
    toggleTheme: async () => {
      await click(document.querySelector('.primary-toolbar-actions [aria-label="切换到夜间主题"]'));
      await wait(() => document.documentElement.dataset.theme === 'night');
    },
  } });
})();
