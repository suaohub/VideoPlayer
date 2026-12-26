(() => {
  const REPO = 'suaohub/VideoPlayer';

  const THEMES = {
    twilight: {
      title: '云端黄昏 · 夜间模式',
      desc: '盛夏云霞与紫金逢魔彗星，柔雾玻璃侧栏映衬大海报主视觉，适合夜间沉浸观影。',
      src: 'assets/shots/theme-twilight.webp',
      accent: '#7c8cff',
      accent2: '#f59e0b',
    },
    sakura: {
      title: '樱吹雪 · 日间模式',
      desc: '和纸暖粉配轻盈飘落樱瓣，顶部「樱落」控件可随时触发花雨互动与浓度调节。',
      src: 'assets/shots/theme-sakura.webp',
      accent: '#f472b6',
      accent2: '#fb7185',
    },
    ink: {
      title: '东方水墨 · 宣纸日间',
      desc: '宣纸底色配朱砂印红与千里江山青绿远山，点击顶部「水墨」可召唤飞鹤与墨韵彩蛋。',
      src: 'assets/shots/theme-ink.webp',
      accent: '#dc2626',
      accent2: '#10b981',
    },
    aurora: {
      title: '极光汐语 · 夜间模式',
      desc: '冰海青紫流纱极光与清冽玻璃质感，长时间浏览大型媒体库依然清爽不刺眼。',
      src: 'assets/shots/theme-aurora.webp',
      accent: '#2dd4bf',
      accent2: '#6366f1',
    },
    rain: {
      title: '青雨听檐 · 夜间模式',
      desc: '烟雨青灰细雨涟漪，搭配顶部听雨控件与白噪音氛围，雨夜追剧看小说格调拉满。',
      src: 'assets/shots/theme-rain.webp',
      accent: '#38bdf8',
      accent2: '#0ea5e9',
    },
    cinema: {
      title: '胶片放映室 · 夜间模式',
      desc: '暖钨琥珀色调与 35mm 胶片齿孔光影，把每一次打开本地媒体库都变成一场私人放映。',
      src: 'assets/shots/theme-cinema.webp',
      accent: '#f59e0b',
      accent2: '#ea580c',
    },
  };

  // Sticky nav scrolled state
  const nav = document.getElementById('siteNav');
  const syncNav = () => {
    if (!nav) return;
    nav.classList.toggle('is-scrolled', window.scrollY > 18);
  };
  window.addEventListener('scroll', syncNav, { passive: true });
  syncNav();

  // Scroll reveal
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
      { threshold: 0.08, rootMargin: '0px 0px -30px 0px' },
    );
    reveals.forEach((el) => io.observe(el));
  } else {
    reveals.forEach((el) => el.classList.add('is-visible'));
  }

  // Interactive Theme Switcher
  const themeTabs = Array.from(document.querySelectorAll('.theme-tab'));
  const themeImg = document.getElementById('themePreviewImg');
  const themeFrame = document.getElementById('themeFrame');
  const themeTitle = document.getElementById('themeMetaTitle');
  const themeDesc = document.getElementById('themeMetaDesc');

  function selectTheme(key) {
    const info = THEMES[key];
    if (!info || !themeImg || !themeFrame) return;

    themeTabs.forEach((btn) => {
      const active = btn.dataset.themeKey === key;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });

    document.documentElement.style.setProperty('--accent', info.accent);
    document.documentElement.style.setProperty('--accent-2', info.accent2);

    themeImg.style.opacity = '0.35';
    const nextImg = new Image();
    nextImg.onload = () => {
      themeImg.src = info.src;
      themeImg.alt = `${info.title} 真实截图`;
      themeImg.style.opacity = '1';
    };
    nextImg.onerror = () => {
      themeImg.src = info.src;
      themeImg.style.opacity = '1';
    };
    nextImg.src = info.src;

    themeFrame.dataset.lightboxSrc = info.src;
    themeFrame.dataset.lightboxCaption = `${info.title} — ${info.desc}`;
    if (themeTitle) themeTitle.textContent = info.title;
    if (themeDesc) themeDesc.textContent = info.desc;
  }

  themeTabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.themeKey) selectTheme(btn.dataset.themeKey);
    });
  });

  // Mini feature screenshot switchers
  document.querySelectorAll('.mini-switcher').forEach((group) => {
    const buttons = Array.from(group.querySelectorAll('.mini-tab'));
    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetId = btn.dataset.switchTarget;
        const nextSrc = btn.dataset.src;
        const caption = btn.dataset.caption || '';
        const img = targetId ? document.getElementById(targetId) : null;
        if (!img || !nextSrc) return;

        buttons.forEach((b) => b.classList.toggle('is-active', b === btn));
        img.style.opacity = '0.4';
        const loader = new Image();
        loader.onload = () => {
          img.src = nextSrc;
          img.style.opacity = '1';
        };
        loader.src = nextSrc;

        const figure = img.closest('[data-lightbox-src]');
        if (figure) {
          figure.dataset.lightboxSrc = nextSrc;
          figure.dataset.lightboxCaption = caption;
        }
      });
    });
  });

  // Lightbox fullscreen preview
  const lightbox = document.getElementById('lightbox');
  const lightboxImg = document.getElementById('lightboxImg');
  const lightboxCaption = document.getElementById('lightboxCaption');
  const lightboxClose = document.getElementById('lightboxClose');

  function openLightbox(src, caption) {
    if (!lightbox || !lightboxImg) return;
    lightboxImg.src = src;
    lightboxImg.alt = caption || 'MediaNest 界面截图';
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

  // Auto-discover latest GitHub Release (.exe direct download + size + tag)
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
      // Silently keep static fallback links to GitHub Releases
    }
  }

  void hydrateLatestRelease();
})();
