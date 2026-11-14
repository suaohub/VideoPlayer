(async () => {
  const results = [];
  const pause = (ms = 60) => new Promise(resolve => setTimeout(resolve, ms));
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  for (let attempt = 0; !window.toolbarFixture && attempt < 100; attempt++) await pause();
  assert(window.toolbarFixture, 'Toolbar fixture did not mount');
  const toolbar = () => document.querySelector('.library-content-toolbar');
  const menu = () => document.querySelector('.toolbar-menu-floating');
  const state = () => window.toolbarFixture.state;
  const click = async (selector) => {
    const element = document.querySelector(selector);
    assert(element, `Missing control: ${selector}`);
    element.click();
    await pause();
  };
  const setWidth = async (width) => {
    window.toolbarFixture.setWidth(width);
    await pause(100);
  };
  const checkLayout = (width) => {
    const bounds = toolbar().getBoundingClientRect();
    assert(Math.abs(bounds.width - width) < 1, `Content width was not ${width}`);
    for (const element of [toolbar(), ...toolbar().querySelectorAll('div, nav, button, .toolbar-count')]) {
      const rect = element.getBoundingClientRect();
      assert(rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1,
        `${width}px: ${element.className} overflows horizontally`);
      assert(rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1,
        `${width}px: ${element.className} overflows vertically`);
      assert(element.scrollWidth <= element.clientWidth + 1,
        `${width}px: ${element.className} has hidden horizontal overflow`);
    }
    for (const selector of ['.media-tabs', '.toolbar-count', '.library-batch-button', '.merge-toolbar-button']) {
      const element = toolbar().querySelector(selector);
      assert(element && getComputedStyle(element).display !== 'none', `${width}px: ${selector} is hidden`);
    }
    return bounds.height;
  };
  Object.assign(window, { checkToolbarLayout: checkLayout });
  for (const theme of ['day', 'night']) {
    document.documentElement.dataset.theme = theme;
    for (const width of [1440, 1280, 1060, 920, 760, 560, 420]) {
      await setWidth(width);
      const height = checkLayout(width);
      if (width === 1440) assert(height <= 56, 'Wide toolbar should remain on one row');
      if (width === 920) assert(height >= 72, 'Constrained toolbar should wrap');
      if (width === 420) assert(getComputedStyle(toolbar()).paddingLeft === '12px', 'Narrow container padding did not apply');
    }
    results.push(`${theme}: all controls fit 7 content widths (420–1440px), with large counts`);
  }

  await click('.media-tab:nth-of-type(2)');
  assert(state().mediaType === 'video', 'Media selection callback failed');
  for (const width of [1440, 420, 920]) {
    await setWidth(width);
    await pause(250);
    const tab = document.querySelector('.media-tab.is-active').getBoundingClientRect();
    const slider = document.querySelector('.media-tab-slider').getBoundingClientRect();
    assert(Math.abs(tab.left - slider.left) <= 1 && Math.abs(tab.width - slider.width) <= 1,
      `Selected media highlight is misaligned at ${width}px`);
  }
  results.push('Media selection highlight follows content resizing');

  await setWidth(1440);
  await click('.sort-control > button');
  const before = document.querySelector('.sort-control').getBoundingClientRect().top;
  await setWidth(920);
  const anchor = document.querySelector('.sort-control').getBoundingClientRect();
  const floating = menu().getBoundingClientRect();
  assert(anchor.top > before, 'Test did not move the open menu anchor onto a wrapped row');
  assert(Math.abs(floating.top - anchor.bottom - 8) < 1, 'Open sort menu did not follow toolbar wrapping');
  const duration = [...menu().querySelectorAll('button')].find(button => button.textContent.includes('视频时长'));
  duration.click();
  await pause();
  assert(state().sortBy === 'duration' && !menu(), 'Sort selection failed');
  await click('.library-toolbar-sort > button');
  assert(state().sortDir === 'asc', 'Sort direction callback failed');
  await click('.library-toolbar-view > button');
  assert(state().showFavorited, 'Favorite filter callback failed');
  await click('[aria-label="列表视图"]');
  assert(state().viewMode === 'list', 'List view callback failed');
  await click('[aria-label="网格视图"]');
  assert(state().viewMode === 'grid', 'Grid view callback failed');
  await click('.library-batch-button:not(.merge-toolbar-button)');
  assert(state().action === 'batch', 'Batch selection callback failed');
  await click('.merge-toolbar-button');
  assert(state().action === 'merge', 'Merge callback failed');
  results.push('Sort, direction, favorites, views, batch and merge actions remain functional');

  await click('.more-control > button');
  for (const width of [420, 1440, 920]) {
    await setWidth(width);
    const anchor = document.querySelector('.more-control').getBoundingClientRect();
    const rect = menu().getBoundingClientRect();
    assert(Math.abs(rect.top - anchor.bottom - 8) < 1, 'More menu did not follow its anchor');
    assert(rect.left >= 7 && rect.right <= window.innerWidth - 7, 'More menu escaped viewport');
  }
  const toggles = [...menu().querySelectorAll('input[type="checkbox"]')];
  toggles[0].click();
  toggles[1].click();
  await pause();
  assert(state().showFavoritedInList && state().fixedLayoutMode, 'More menu settings failed');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await pause();
  assert(!menu() && document.activeElement === document.querySelector('.more-control > button'), 'Escape did not close menu and return focus');
  await click('.more-control > button');
  await click('.toolbar-menu-item');
  assert(state().action === 'feed' && !menu(), 'More menu action failed');
  results.push('Open menus follow sidebar/content resizing, stay visible and preserve interactions');

  window.toolbarFixture.setBatchSelectionMode(true);
  await pause();
  assert(!document.querySelector('.library-batch-button'), 'Selection mode shows conflicting batch actions');
  window.toolbarFixture.setBatchSelectionMode(false);
  window.toolbarFixture.setMergeSelectionMode(true);
  await pause();
  assert(!document.querySelector('.merge-toolbar-button'), 'Merge mode shows duplicate merge action');
  window.toolbarFixture.setMergeSelectionMode(false);
  await pause();
  results.push('Selection mode visibility is preserved');
  return results;
})();
