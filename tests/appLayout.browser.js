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
  await wait(() => document.querySelector('.overview-page') && document.querySelector('.library-sidebar')?.clientWidth === 359);
  Object.assign(window, { appLayoutCheck: {
    waitForResize: () => pause(250), library, health, settings, closeSettings, selectSettings,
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
      const range = document.querySelector('#settings-backdrop-blur');
      const original = range.value;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(range, '20');
      range.dispatchEvent(new Event('input', { bubbles: true }));
      await pause();
      assert(document.querySelector('output[for="settings-backdrop-blur"]').textContent === '20px', 'Blur slider value does not update');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(range, original);
      range.dispatchEvent(new Event('input', { bubbles: true }));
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
      await health();
      await settings();
      await closeSettings();
      return 'overview, list, toolbar, health and all 4 settings tabs fit';
    },
    collapsedSidebar: async () => {
      await click(document.querySelector('.library-batch-button'));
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
