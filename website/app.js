(() => {
  const REPO = 'suaohub/VideoPlayer';

  const HERO_PRESETS = {
    twilight: {
      bar: 'MediaNest 概览工作台 · 云端黄昏（夜间模式）',
      src: 'assets/shots/theme-twilight.webp',
      caption: 'MediaNest 概览首页（云端黄昏·夜间）— 自动续播进度条、为你选的片单、自定义合集与目录树',
    },
    ink: {
      bar: 'MediaNest 概览工作台 · 东方水墨（宣纸日间）',
      src: 'assets/shots/theme-ink.webp',
      caption: 'MediaNest 概览首页（东方水墨·宣纸日间）— 宣纸朱砂与千里江山氛围 + 顶部互动水墨弹层',
    },
    sakura: {
      bar: 'MediaNest 概览工作台 · 樱吹雪（和纸日间）',
      src: 'assets/shots/theme-sakura.webp',
      caption: 'MediaNest 概览首页（樱吹雪·和纸日间）— 柔粉落樱与通透日间界面',
    },
  };

  const CONSOLES = {
    library: [
      {
        bar: '多栏自适应瀑布流 · 网格视图',
        title: '多栏自适应瀑布流',
        desc: '自动贴合每部视频原始横竖屏比例，展示 FFmpeg 并发生成的真实封面、时长、分辨率与体积，虚拟滚动确保万级媒体依然 60fps 零抖动。',
        src: 'assets/shots/feature-waterfall.webp',
        chips: ['真实截帧封面', '自适应横竖比例', '60fps 虚拟滚动'],
      },
      {
        bar: '高密度紧凑列表视图 · 网格 / 列表一键切换',
        title: '高密度紧凑列表视图',
        desc: '点击工具栏「列表视图」立即切为紧凑行模式，单屏扫视更多条目，并直接呈现分辨率、时长、体积、格式与收藏星标，适合大库高效筛查。',
        src: 'assets/shots/detail-list-view.webp',
        chips: ['一键网格/列表切换', '高信息密度', '视图偏好自动记忆'],
      },
      {
        bar: '6 维智能排序菜单 + 左侧目录自然排序',
        title: '多维度排序与 Windows 自然排序',
        desc: '媒体列表支持按「最近添加 / 名称 / 文件大小 / 视频时长 / 修改时间 / 随机」6 维排序与一键升降序反转；左侧目录树额外支持 Windows 风格自然排序（如 第2集 排在 第10集 前面）。',
        src: 'assets/shots/detail-sort-menu.webp',
        chips: ['6 维媒体排序', '升降序一键反转', '目录自然排序'],
      },
      {
        bar: '更多视图控制 · 卡片大小无级滑块 & 沉浸式刷视频',
        title: '精细视图调节与沉浸式刷视频',
        desc: '展开「更多」即可实时拖动 120px~420px 卡片尺寸滑块、开关「固定列表布局」防高度跳动、控制列表是否显示收藏，或一键进入全屏上下滑动的「沉浸式刷视频」模式。',
        src: 'assets/shots/detail-more-menu.webp',
        chips: ['120~420px 卡片滑块', '沉浸式刷视频', '固定列表布局'],
      },
      {
        bar: 'Ctrl + K 全局命令与瞬时搜索面板',
        title: 'Ctrl + K 全库毫秒直达',
        desc: '随时按下 Ctrl + K 唤起全局命令面板，基于 SQLite FTS5 倒排索引毫秒模糊匹配视频、小说、漫画、目录与自定义合集，纯键盘即可回车直达播放或跳转页面。',
        src: 'assets/shots/feature-command-palette.webp',
        chips: ['FTS5 毫秒检索', '全媒体跨类直达', '键盘流操作'],
      },
      {
        bar: '批量整理模式 · 跨目录合集 & 印章分类',
        title: '批量整理、印章快分与跨目录合集',
        desc: '开启「批量整理」勾选多部媒体，底部立即弹出悬浮批操作条：一键加入跨目录自定义合集、批量打整理分类、取消收藏或移入回收站；也可开启「印章分类」单击卡片极速归类。',
        src: 'assets/shots/detail-batch-organize.webp',
        chips: ['悬浮批操作浮栏', '跨目录合集歌单', '印章单击快分'],
      },
    ],
    reading: [
      {
        bar: 'TXT / EPUB 小说阅读器 · 暖纸双页 3D 仿真翻书',
        title: '纸张双页 3D 仿真翻书',
        desc: '切至「纸张 + 横向 + 双页」后自动构建实体书对开版面、书脊折痕阴影与 3D 翻页动画，支持键盘左右键与鼠标滚轮自然翻阅，自动保存每本书的精确字符阅读断点。',
        src: 'assets/shots/feature-novel-bookflip.webp',
        chips: ['3D 仿真翻页', '书脊阴影版式', '精准阅读断点'],
      },
      {
        bar: '自动章节目录 + 排版纸色与简繁转换浮层',
        title: '深度排版定制、简繁转换与离线听书',
        desc: '自动识别 TXT/EPUB 中文章节目录，右上角集中提供阅读字体、行距、多款护眼纸色、OpenCC 简繁一键转换、沉浸阅读开关、全文查找、书签及本地离线 TTS 语音听书控制。',
        src: 'assets/shots/detail-reader-typo-toc.webp',
        chips: ['自动解析章节', 'OpenCC 简繁转换', '本地 TTS 听书'],
      },
      {
        bar: '精装小说书架 & 漫画图集无损直读',
        title: '精装书籍封面墙与漫画馆',
        desc: 'EPUB 自动提取真实插画封面，TXT 自动生成典雅精装书脊封面；漫画模块支持本地图片文件夹与 CBZ / ZIP 归档免解压直读，提供条漫滚动、单页、双页跨页与放大拖拽平移。',
        src: 'assets/shots/detail-novels-shelf.webp',
        chips: ['EPUB 封面提取', '精装书脊排版', 'CBZ/ZIP 免解压'],
      },
    ],
    workbench: [
      {
        bar: '压缩画质验收 · 卷帘滑动逐像素对比',
        title: '卷帘滑动逐像素对比',
        desc: '实测将高码率 H.264 压至 HEVC 节省 82% 空间后，直接左右拖动中央卷帘分割线在同一画面逐像素对比清晰度与细节，支持 2x 局部放大与双击居中复位。',
        src: 'assets/shots/detail-compare-curtain.webp',
        chips: ['拖动卷帘分割线', '2x 细节放大', '实时节省率统计'],
      },
      {
        bar: '压缩画质验收 · 左右并排双画面同步对比',
        title: '左右并排同步画质对比',
        desc: '原片与 HEVC 压缩成品左右同框同步播放，支持 ±1s / ±5s 步进、0.5x~2x 倍速、自由切换「听原片 / 听成品 / 静音」，肉眼验收满意后一键将原片移入安全回收站。',
        src: 'assets/shots/detail-compare-side.webp',
        chips: ['双画面严格同步', '音轨与倍速切换', '满意一键收原片'],
      },
      {
        bar: '视频高画质压缩工作台 · HEVC / H.265 硬件加速',
        title: 'HEVC 高画质压缩工作台',
        desc: '提供高画质 / 平衡推荐 / 极限瘦身三档 CQ 预设、分辨率上限与原音轨直拷；自动优先 GPU 硬编并在驱动不兼容时无缝回退 CPU，内置智能码率评估与「防越压越大」保护。',
        src: 'assets/shots/detail-compress-workbench.webp',
        chips: ['CQ 精细档位', 'GPU 自动回退', '防越压越大保护'],
      },
      {
        bar: '文件分析 · 智能重复视频查重',
        title: '两阶段重复视频查重引擎',
        desc: '后台持续扫描同大小快速哈希（100% 完全重复）与近似时长画面指纹（不同编码/码率的同内容视频），自动推荐保留原件、支持双视频同框画质对比并测算可释放空间。',
        src: 'assets/shots/feature-duplicates.webp',
        chips: ['哈希 + 画面指纹', '推荐保留原件', '后台无感扫描'],
      },
      {
        bar: '文件分析 · 交互式空间树图（Treemap）',
        title: '交互式空间树图洞察硬盘占用',
        desc: '将所有已导入目录按字节体积绘制为色彩鲜明的空间树图，清晰标注视频、音频、小说、漫画各自占比；支持点击任意目录逐层下钻并按类型筛选定位大户。',
        src: 'assets/shots/feature-treemap.webp',
        chips: ['可视化空间树图', '按媒体类型筛选', '逐层下钻定位'],
      },
      {
        bar: '文件分析 · Top 50 大文件占用排行',
        title: '大文件排行榜与一键压缩瘦身',
        desc: '按文件体积从大到小列出前 50 个巨无霸媒体，支持关键词实时过滤、直接播放核验、一键送入高画质 HEVC 硬件压缩工作台，或标记移入安全回收站。',
        src: 'assets/shots/detail-analysis-top.webp',
        chips: ['Top 50 体积排行', '直达 HEVC 压缩', '安全回收站保护'],
      },
      {
        bar: '视频合并工作台 · 无损直拼与智能重编码',
        title: '多片段视频合并工作台',
        desc: '按编码与无损兼容性自动分组，支持多片段拖拽排序：参数一致时极速无损直拼，异构编码自动硬件加速重编码并在成品落盘前做时长与音轨自动校验。',
        src: 'assets/shots/detail-merge-workbench.webp',
        chips: ['按编码自动分组', '极速无损直拼', '成品自动校验'],
      },
      {
        bar: '片头片尾跳过工作台 · 追剧神器',
        title: '剧集片头片尾自动跳过与批量裁剪',
        desc: '面向连续剧与番剧目录自动识别片头片尾区间：既可只保存跳过标记、在 mpv 播放时自动跳过（零改动原文件、保留云盘秒传哈希），也支持批量无损裁剪输出纯净版。',
        src: 'assets/shots/detail-trim-workbench.webp',
        chips: ['零改原文件跳过', '保留秒传哈希', '批量无损裁剪'],
      },
    ],
  };

  const THEMES = {
    twilight: {
      bar: '云端黄昏 · 夜间模式',
      title: '云端黄昏 · 盛夏云霞与紫金逢魔彗星',
      desc: '柔雾玻璃侧栏与星空暮色渐层相融，夜间看片沉浸不刺眼，同时支持自定义壁纸与弹窗毛玻璃模糊度实时调节。',
      src: 'assets/shots/theme-twilight.webp',
      chips: ['逢魔紫金星轨', '日夜双模式', '顶部暮色互动'],
      accent: '#7c8cff',
      accent2: '#f59e0b',
    },
    sakura: {
      bar: '樱吹雪 · 日间模式',
      title: '樱吹雪 · 和纸暖粉与落樱纷飞',
      desc: '通透明亮的日间和纸底色配飘落樱花花瓣，顶部「樱落」按钮可随时呼出互动面板调节花雨浓度或触发樱吹雪彩蛋。',
      src: 'assets/shots/theme-sakura.webp',
      chips: ['和纸日间柔粉', '实时落樱粒子', '顶部樱落控件'],
      accent: '#f472b6',
      accent2: '#fb7185',
    },
    ink: {
      bar: '东方水墨 · 宣纸日间模式',
      title: '东方水墨 · 宣纸朱砂与青绿千里江山',
      desc: '温润宣纸质感搭配朱砂印章点缀与远山青绿剪影，点开顶部「水墨」控件可随时落墨、调节墨韵或召唤飞鹤掠过屏幕。',
      src: 'assets/shots/theme-ink.webp',
      chips: ['宣纸朱砂配色', '千里江山远景', '水墨飞鹤彩蛋'],
      accent: '#dc2626',
      accent2: '#10b981',
    },
    snow: {
      bar: '霜雪初霁 · 日间模式',
      title: '霜雪初霁 · 冰川雾蓝与细雪轻扬',
      desc: '极简清冽的冰川白蓝日间配色，伴随轻柔飘雪动效，非常适合白天整理大型目录与高强度检索筛选。',
      src: 'assets/shots/theme-snow-day.webp',
      chips: ['冰川清透日间', '细雪飘落动效', '顶部初雪互动'],
      accent: '#38bdf8',
      accent2: '#6366f1',
    },
    aurora: {
      bar: '极光汐语 · 夜间模式',
      title: '极光汐语 · 冰海青紫与极光流纱',
      desc: '青碧与深靛流纱极光铺陈整个背景，玻璃卡片通透清亮，兼顾夜间护眼与高对比度文字清晰度。',
      src: 'assets/shots/theme-aurora.webp',
      chips: ['流纱极光渐变', '夜间护眼高对比', '顶部极光互动'],
      accent: '#2dd4bf',
      accent2: '#6366f1',
    },
    rain: {
      bar: '青雨听檐 · 夜间模式',
      title: '青雨听檐 · 烟雨青灰与细雨白噪音',
      desc: '斜落细雨丝与涟漪光影交织，顶部「听雨」控件更内置柔和雨声白噪音，让深夜追剧、看小说氛围感拉满。',
      src: 'assets/shots/theme-rain.webp',
      chips: ['细雨涟漪动效', '内置听雨白噪音', '烟雨青灰调性'],
      accent: '#0ea5e9',
      accent2: '#14b8a6',
    },
    cinema: {
      bar: '胶片放映室 · 夜间模式',
      title: '胶片放映室 · 暖钨琥珀与 35mm 胶片质感',
      desc: '还原复古放映室暖钨灯光与 35mm 胶片齿孔装饰边框，把每一次打开本地媒体库都变成仪式感十足的私人放映。',
      src: 'assets/shots/theme-cinema.webp',
      chips: ['35mm 胶片边框', '暖钨放映光影', '复古影院格调'],
      accent: '#f59e0b',
      accent2: '#ea580c',
    },
    christmas: {
      bar: '圣诞夜语 · 夜间模式',
      title: '圣诞夜语 · 松林暖金与彩灯飞雪',
      desc: '节庆限定松林暖金氛围，支持切换彩灯节奏、点击触发礼花星芒并召唤圣诞雪橇划过夜空。',
      src: 'assets/shots/theme-christmas.webp',
      chips: ['节庆彩灯模式', '雪橇与礼花彩蛋', '松林暖金视觉'],
      accent: '#10b981',
      accent2: '#ef4444',
    },
    appearance: {
      bar: '设置中心 · 外观与个性化面板',
      title: '外观中心 · 12 套主题卡片墙与自由透明度',
      desc: '在设置中心一站切换日/夜模式、媒体分类交互方式（侧栏联动 / 顶栏筛选）、12 套主题预览卡、本地自定义壁纸与弹窗毛玻璃模糊度。',
      src: 'assets/shots/detail-settings-appearance.webp',
      chips: ['12 套主题总览', '侧栏/顶栏布局切换', '壁纸与毛玻璃调节'],
      accent: '#818cf8',
      accent2: '#f472b6',
    },
  };

  // Helper: smooth image crossfade
  function swapImage(imgEl, nextSrc, nextAlt) {
    if (!imgEl || !nextSrc) return;
    if (imgEl.getAttribute('src') === nextSrc) return;
    imgEl.style.opacity = '0.32';
    const loader = new Image();
    loader.onload = () => {
      imgEl.src = nextSrc;
      if (nextAlt) imgEl.alt = nextAlt;
      imgEl.style.opacity = '1';
    };
    loader.onerror = () => {
      imgEl.src = nextSrc;
      imgEl.style.opacity = '1';
    };
    loader.src = nextSrc;
  }

  // 1. Site-wide Day / Night Mode Toggle (also smoothly syncs Hero vibe!)
  const rootEl = document.documentElement;
  const siteThemeToggle = document.getElementById('siteThemeToggle');
  const siteThemeLabel = document.getElementById('siteThemeLabel');
  const heroImg = document.getElementById('heroImg');
  const heroFigure = document.getElementById('heroFigure');
  const heroStageCaption = document.getElementById('heroStageCaption');
  const heroPills = Array.from(document.querySelectorAll('.hero-pill'));

  function setHeroPreset(key) {
    const preset = HERO_PRESETS[key];
    if (!preset) return;
    heroPills.forEach((btn) => btn.classList.toggle('is-active', btn.dataset.heroKey === key));
    swapImage(heroImg, preset.src, preset.caption);
    if (heroStageCaption) heroStageCaption.textContent = preset.bar;
    if (heroFigure) {
      heroFigure.dataset.lightboxSrc = preset.src;
      heroFigure.dataset.lightboxCaption = preset.caption;
    }
  }

  heroPills.forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.heroKey) setHeroPreset(btn.dataset.heroKey);
    });
  });

  function applySiteTheme(mode, syncHero = false) {
    const next = mode === 'day' ? 'day' : 'night';
    rootEl.setAttribute('data-site-theme', next);
    if (siteThemeLabel) siteThemeLabel.textContent = next === 'day' ? '日间' : '夜间';
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', next === 'day' ? '#f6f7fb' : '#05070e');
    try { localStorage.setItem('medianest-site-theme', next); } catch {}
    if (syncHero) {
      setHeroPreset(next === 'day' ? 'ink' : 'twilight');
    }
  }

  const initialSiteTheme = rootEl.getAttribute('data-site-theme') === 'day' ? 'day' : 'night';
  applySiteTheme(initialSiteTheme, initialSiteTheme === 'day');

  siteThemeToggle?.addEventListener('click', () => {
    const current = rootEl.getAttribute('data-site-theme') === 'day' ? 'day' : 'night';
    applySiteTheme(current === 'day' ? 'night' : 'day', true);
  });

  // 2. Sticky Nav Scroll State
  const nav = document.getElementById('siteNav');
  const syncNav = () => nav?.classList.toggle('is-scrolled', window.scrollY > 18);
  window.addEventListener('scroll', syncNav, { passive: true });
  syncNav();

  // 3. Scroll Reveal
  const reveals = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            io.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.06, rootMargin: '0px 0px -24px 0px' },
    );
    reveals.forEach((el) => io.observe(el));
  } else {
    reveals.forEach((el) => el.classList.add('is-visible'));
  }

  // 4. Interactive Multi-Tab Feature Consoles (Library, Reading, Workbench)
  document.querySelectorAll('[data-console]').forEach((consoleEl) => {
    const key = consoleEl.getAttribute('data-console');
    const items = key ? CONSOLES[key] : null;
    if (!items || items.length === 0) return;

    const tabs = Array.from(consoleEl.querySelectorAll('.console-tab'));
    const imgEl = consoleEl.querySelector('[data-console-img]');
    const figEl = consoleEl.querySelector('[data-console-figure]');
    const barEl = consoleEl.querySelector('[data-console-bar]');
    const titleEl = consoleEl.querySelector('[data-console-title]');
    const descEl = consoleEl.querySelector('[data-console-desc]');
    const chipsEl = consoleEl.querySelector('[data-console-chips]');
    const counterEl = consoleEl.querySelector('[data-console-counter]');
    const prevBtn = consoleEl.querySelector('[data-console-prev]');
    const nextBtn = consoleEl.querySelector('[data-console-next]');

    let activeIdx = 0;

    function selectIndex(idx) {
      activeIdx = ((idx % items.length) + items.length) % items.length;
      const item = items[activeIdx];
      tabs.forEach((tab, i) => {
        const active = i === activeIdx;
        tab.classList.toggle('is-active', active);
        tab.setAttribute('aria-selected', String(active));
      });
      swapImage(imgEl, item.src, `${item.title} — MediaNest 真机界面`);
      if (figEl) {
        figEl.setAttribute('data-lightbox-src', item.src);
        figEl.setAttribute('data-lightbox-caption', `${item.title} — ${item.desc}`);
      }
      if (barEl) barEl.textContent = item.bar;
      if (titleEl) titleEl.textContent = item.title;
      if (descEl) descEl.textContent = item.desc;
      if (counterEl) counterEl.textContent = `${activeIdx + 1} / ${items.length}`;
      if (chipsEl) {
        chipsEl.innerHTML = item.chips.map((c) => `<span>${c}</span>`).join('');
      }
    }

    tabs.forEach((tab, idx) => tab.addEventListener('click', () => selectIndex(idx)));
    prevBtn?.addEventListener('click', () => selectIndex(activeIdx - 1));
    nextBtn?.addEventListener('click', () => selectIndex(activeIdx + 1));
  });

  // 5. Interactive 12-Theme Cinema Gallery
  const themeTabs = Array.from(document.querySelectorAll('.theme-tab'));
  const themeImg = document.getElementById('themePreviewImg');
  const themeFigure = document.getElementById('themeFigure');
  const themeStageTitle = document.getElementById('themeStageTitle');
  const themeMetaTitle = document.getElementById('themeMetaTitle');
  const themeMetaDesc = document.getElementById('themeMetaDesc');
  const themeMetaChips = document.getElementById('themeMetaChips');

  function selectTheme(key) {
    const info = THEMES[key];
    if (!info) return;
    themeTabs.forEach((btn) => {
      const active = btn.dataset.themeKey === key;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    rootEl.style.setProperty('--accent', info.accent);
    rootEl.style.setProperty('--accent-2', info.accent2);

    swapImage(themeImg, info.src, `${info.title} 真机界面`);
    if (themeFigure) {
      themeFigure.dataset.lightboxSrc = info.src;
      themeFigure.dataset.lightboxCaption = `${info.title} — ${info.desc}`;
    }
    if (themeStageTitle) themeStageTitle.textContent = info.bar;
    if (themeMetaTitle) themeMetaTitle.textContent = info.title;
    if (themeMetaDesc) themeMetaDesc.textContent = info.desc;
    if (themeMetaChips) {
      themeMetaChips.innerHTML = info.chips.map((c) => `<span>${c}</span>`).join('');
    }
  }

  themeTabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.themeKey) selectTheme(btn.dataset.themeKey);
    });
  });

  // 6. Fullscreen Image Lightbox
  const lightbox = document.getElementById('lightbox');
  const lightboxImg = document.getElementById('lightboxImg');
  const lightboxCaption = document.getElementById('lightboxCaption');
  const lightboxClose = document.getElementById('lightboxClose');

  function openLightbox(src, caption) {
    if (!lightbox || !lightboxImg) return;
    lightboxImg.src = src;
    lightboxImg.alt = caption || 'MediaNest 原图预览';
    if (lightboxCaption) lightboxCaption.textContent = caption || '';
    lightbox.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeLightbox() {
    if (!lightbox || lightbox.hidden) return;
    lightbox.hidden = true;
    document.body.style.overflow = '';
  }

  document.querySelectorAll('[data-lightbox-src]').forEach((el) => {
    el.addEventListener('click', () => {
      const src = el.getAttribute('data-lightbox-src');
      const caption = el.getAttribute('data-lightbox-caption') || '';
      if (src) openLightbox(src, caption);
    });
  });

  lightboxClose?.addEventListener('click', closeLightbox);
  lightbox?.addEventListener('click', (event) => {
    if (event.target === lightbox) closeLightbox();
  });
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeLightbox();
  });

  // 7. Auto-hydrate Latest GitHub Release (.exe direct link & size)
  async function hydrateLatestRelease() {
    try {
      const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json' },
      });
      if (!res.ok) return;
      const release = await res.json();
      const tag = typeof release.tag_name === 'string' && /^v\d+/i.test(release.tag_name)
        ? release.tag_name
        : null;
      const exeAsset = Array.isArray(release.assets)
        ? release.assets.find((a) => /setup.*\.exe$/i.test(a.name))
          || release.assets.find((a) => /\.exe$/i.test(a.name))
        : null;

      if (tag) {
        document.querySelectorAll('[data-release-tag]').forEach((el) => {
          el.textContent = tag;
        });
      }
      if (exeAsset?.browser_download_url) {
        const sizeMb = exeAsset.size ? `${(exeAsset.size / (1024 * 1024)).toFixed(0)} MB` : 'Windows x64';
        document.querySelectorAll('[data-download-direct]').forEach((el) => {
          el.setAttribute('href', exeAsset.browser_download_url);
        });
        document.querySelectorAll('[data-download-meta]').forEach((el) => {
          el.textContent = `${tag || 'Latest'} · ${sizeMb}`;
        });
      }
    } catch {
      // Keep static fallback links gracefully
    }
  }

  void hydrateLatestRelease();
})();
