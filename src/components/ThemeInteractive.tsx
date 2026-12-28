import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { getThemePaletteMeta, type PoeticThemePalette, type ThemePalette } from '../themePalettes';
import './ThemeInteractive.css';

export type PoeticPalette = PoeticThemePalette;
export type ThemeFxIntensity = 'normal' | 'vivid' | 'calm';

export function isPoeticInteractivePalette(palette: ThemePalette): palette is PoeticPalette {
  return getThemePaletteMeta(palette).interactive === 'poetic';
}

export function getPoeticFxModeLabel(palette: PoeticPalette, mode: ThemeFxIntensity): string {
  return `${POETIC_THEMES[palette].title}氛围已切换为「${POETIC_THEMES[palette].modeLabels[mode].label}」`;
}

interface ThemeInteractiveMeta {
  badge: string;
  title: string;
  toyTitle: string;
  burstLabel: string;
  burstTitle: string;
  summonLabel: string;
  summonTitle: string;
  summonNotice: string;
  flyerLabel: string;
  flyerCatchWish: string;
  modeLabels: Record<ThemeFxIntensity, { label: string; short: string }>;
  wishes: string[];
  burstColors: string[];
  burstGlyphs: string[];
}

const POETIC_THEMES: Record<PoeticPalette, ThemeInteractiveMeta> = {
  starlight: {
    badge: '晴穹星表',
    title: '星穹星图',
    toyTitle: '轻转黄铜浑天仪 · 洒下细碎星辉',
    burstLabel: '✦ 星辉',
    burstTitle: '拨动浑天仪洒下鎏金星尘（点空白处也能轻点亮微星）',
    summonLabel: '🌠 流星',
    summonTitle: '召唤一颗香槟银金流星掠过星穹天幕（点击可许愿）',
    summonNotice: '🌠 一颗流星正掠过星图天幕，快点住它许个愿吧！',
    flyerLabel: '星穹许愿流星彩蛋',
    flyerCatchWish: '✦ 捕捉到星穹流星啦！愿你的星图与片单永远明亮清澈。',
    modeLabels: {
      normal: { label: '微光星轨', short: '微光' },
      vivid: { label: '星河璀璨', short: '星河' },
      calm: { label: '素图观星', short: '静图' },
    },
    wishes: [
      '星图缓缓旋转，今晚选一部节奏舒缓的佳片慢慢欣赏吧',
      '点击页面空白处，指尖可以点亮几颗轻盈的鎏金微星',
      '仰望星空的人总有耐心——好书与好电影都值得留白细读',
      '浑天仪定格了今夜星位，愿此刻安宁清澈',
      '晴穹之下万物有序，把喜欢的收藏都妥帖安放吧',
    ],
    burstColors: ['#d8bc82', '#9cb8e3', '#f2dda4', '#23457d', '#ffffff'],
    burstGlyphs: ['✦', '✧', '⋆'],
  },
  prayer: {
    badge: '曦光圣殿',
    title: '晨曦祈愿',
    toyTitle: '轻触鎏金花簪 · 扬起曦光微尘与落英',
    burstLabel: '✦ 祈愿',
    burstTitle: '洒下一阵晨曦金尘与素白花瓣（点空白处也能点亮金光微尘）',
    summonLabel: '🕊️ 光羽',
    summonTitle: '召唤一缕承载心愿的晨曦金光羽掠过屏幕（点击可收祝福）',
    summonNotice: '🕊️ 一缕暖金光羽正随晨风飘来，轻点它收下此刻祈愿！',
    flyerLabel: '晨曦光羽彩蛋',
    flyerCatchWish: '✨ 接住晨曦里的祈愿光羽啦！愿你今日心安明朗、诸事顺遂。',
    modeLabels: {
      normal: { label: '晨光微尘', short: '微尘' },
      vivid: { label: '金晖落英', short: '落英' },
      calm: { label: '静谧祈愿', short: '静谧' },
    },
    wishes: [
      '晨光透过檐廊落下，愿你今晚选到一部让心里发暖的作品',
      '轻点页面空白处，指尖会浮起几粒细碎的晨曦金尘',
      '合掌片刻，把奔忙留在门外，这一方光影世界只属于你',
      '白花与金晖轻拂片库，愿每份珍藏都被温柔对待',
      '暮灯微亮、微风轻缓，今晚不必着急，慢慢看就好',
    ],
    burstColors: ['#efc67a', '#fff6e0', '#8eb6f0', '#ee787e', '#ffffff'],
    burstGlyphs: ['✿', '✦', '✧'],
  },
  ink: {
    badge: '宋韵素墨',
    title: '东方水墨',
    toyTitle: '轻落朱砂方印 · 素宣晕开松烟墨韵',
    burstLabel: '🖌️ 落墨',
    burstTitle: '蘸墨轻点，素宣晕染水墨涟漪（点空白处也能落墨生烟）',
    summonLabel: '🦢 飞鹤',
    summonTitle: '召唤一只水墨丹顶仙鹤掠过烟岚远山',
    summonNotice: '🦢 鹤影掠过寒山烟岚，点住它收获墨韵雅句！',
    flyerLabel: '水墨飞鹤彩蛋',
    flyerCatchWish: '🖌️ 鹤影惊墨，清气满卷！愿你心境澄明、诸事从容。',
    modeLabels: {
      normal: { label: '淡墨烟岚', short: '烟岚' },
      vivid: { label: '泼墨疏竹', short: '泼墨' },
      calm: { label: '素宣留白', short: '留白' },
    },
    wishes: [
      '墨分五色，白计黑当；留白处最宜静读一卷好书或细品一帧慢镜',
      '点击页面空白处，松烟淡墨如在宣纸上缓缓晕开',
      '寒江独钓、疏竹横斜，把喧嚣留在画卷之外',
      '一盏清茶，半卷松烟，此刻光阴皆归你所有',
      '落墨无声，远山含黛，愿今晚安然入梦',
    ],
    burstColors: ['#242826', '#525855', '#878d8a', '#c9c5bc', '#9b2c25'],
    burstGlyphs: ['◦', '·', '✦'],
  },
};

interface BurstParticle {
  id: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  rot: number;
  scale: number;
  color: string;
  glyph: string;
  delay: number;
}

interface WaterRipple {
  id: number;
  x: number;
  y: number;
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      'button, a, input, textarea, select, label, [role="button"], [role="menu"], [role="dialog"], .video-card, .video-list-row, .folder-row, .sidebar-nav-item, .overview-media-card, .overview-hero-feature, .music-player, .settings-window',
    ),
  );
}

interface ThemeInteractiveOverlayProps {
  palette: PoeticPalette;
  fxMode: ThemeFxIntensity;
  summonRunId: number;
  burstRequest: { id: number; x?: number; y?: number } | null;
  onFlyerClick: (x: number, y: number, wish: string) => void;
}

/**
 * 东方水墨主题前景互动层：
 * - 零点击阻塞（pointer-events: none，仅水墨飞鹤本体可点）
 * - 点击空白处与落墨爆发晕开淡墨涟漪，播完自动销毁 DOM
 */
export function ThemeInteractiveOverlay({
  palette,
  fxMode,
  summonRunId,
  burstRequest,
  onFlyerClick,
}: ThemeInteractiveOverlayProps) {
  const meta = POETIC_THEMES[palette];
  const [flyerKey, setFlyerKey] = useState(0);
  const [flyerVisible, setFlyerVisible] = useState(false);
  const [particles, setParticles] = useState<BurstParticle[]>([]);
  const [ripples, setRipples] = useState<WaterRipple[]>([]);
  const flyerHideRef = useRef<number | null>(null);
  const cleanupTimersRef = useRef<Set<number>>(new Set());
  const nextRippleIdRef = useRef(1);
  const miniBurstIdRef = useRef(90000);

  const scheduleCleanup = useCallback((fn: () => void, delayMs: number) => {
    const id = window.setTimeout(() => {
      cleanupTimersRef.current.delete(id);
      fn();
    }, delayMs);
    cleanupTimersRef.current.add(id);
  }, []);

  const reducedMotion = useMemo(
    () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    [],
  );

  const launchFlyer = useCallback(() => {
    if (reducedMotion) return;
    setFlyerKey((k) => k + 1);
    setFlyerVisible(true);
    if (flyerHideRef.current != null) window.clearTimeout(flyerHideRef.current);
    const duration = palette === 'starlight' ? 5400 : 10800;
    flyerHideRef.current = window.setTimeout(() => {
      setFlyerVisible(false);
      flyerHideRef.current = null;
    }, duration);
  }, [palette, reducedMotion]);

  // 切换主题时重置短暂特效，并偶发一次墨鹤掠影（calm 模式不自动打扰）
  useEffect(() => {
    setParticles([]);
    setRipples([]);
    setFlyerVisible(false);
    if (reducedMotion || fxMode === 'calm') return undefined;
    const first = window.setTimeout(launchFlyer, 4500);
    const interval = window.setInterval(launchFlyer, 46000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(interval);
      if (flyerHideRef.current != null) {
        window.clearTimeout(flyerHideRef.current);
        flyerHideRef.current = null;
      }
    };
  }, [palette, fxMode, launchFlyer, reducedMotion]);

  // 手动召唤水墨飞鹤
  useEffect(() => {
    if (summonRunId > 0) launchFlyer();
  }, [summonRunId, launchFlyer]);

  // 触发爆发特效（水墨叠加淡墨涟漪，星穹绽放鎏金星尘）
  const spawnBurst = useCallback((originX: number, originY: number, count: number, seedId: number) => {
    if (reducedMotion) return;
    if (palette === 'ink') {
      const ids = [nextRippleIdRef.current++, nextRippleIdRef.current++, nextRippleIdRef.current++];
      const rippleBatch: WaterRipple[] = [
        { id: ids[0], x: originX, y: originY },
        { id: ids[1], x: originX + (Math.random() - 0.5) * 90, y: originY + (Math.random() - 0.5) * 60 },
        { id: ids[2], x: originX + (Math.random() - 0.5) * 110, y: originY + (Math.random() - 0.5) * 70 },
      ];
      setRipples((prev) => [...prev.slice(-4), ...rippleBatch]);
      scheduleCleanup(() => {
        setRipples((prev) => prev.filter((item) => !ids.includes(item.id)));
      }, 1250);
    }

    const batch: BurstParticle[] = Array.from({ length: count }, (_, i) => {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.42;
      const dist = (count <= 6 ? 24 : 64) + Math.random() * (count <= 6 ? 42 : 165);
      return {
        id: seedId * 100 + i,
        x: originX,
        y: originY,
        dx: Math.cos(angle) * dist,
        dy: Math.sin(angle) * dist - 34,
        rot: Math.round((Math.random() - 0.5) * 380),
        scale: (count <= 6 ? 0.62 : 0.78) + Math.random() * 0.68,
        color: meta.burstColors[i % meta.burstColors.length],
        glyph: meta.burstGlyphs[i % meta.burstGlyphs.length],
        delay: Math.round(Math.random() * 85),
      };
    });
    const batchIds = new Set(batch.map((item) => item.id));
    setParticles((prev) => (count <= 6 ? [...prev.slice(-24), ...batch] : batch));
    scheduleCleanup(() => {
      setParticles((prev) => prev.filter((item) => !batchIds.has(item.id)));
    }, 1820);
  }, [meta.burstColors, meta.burstGlyphs, palette, reducedMotion, scheduleCleanup]);

  useEffect(() => {
    if (!burstRequest) return;
    const x = burstRequest.x ?? window.innerWidth * 0.5;
    const y = burstRequest.y ?? window.innerHeight * 0.44;
    spawnBurst(x, y, 22, burstRequest.id);
  }, [burstRequest, spawnBurst]);

  // 点击页面空白处微互动：东方水墨晕开淡墨涟漪，星穹星图轻点亮几颗微星
  useEffect(() => {
    if (reducedMotion) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || isInteractiveTarget(event.target)) return;
      if (palette === 'ink') {
        const id = nextRippleIdRef.current++;
        setRipples((prev) => [...prev.slice(-4), { id, x: event.clientX, y: event.clientY }]);
        scheduleCleanup(() => {
          setRipples((prev) => prev.filter((item) => item.id !== id));
        }, 1200);
      } else if (palette === 'starlight' || palette === 'prayer') {
        spawnBurst(event.clientX, event.clientY, 5, miniBurstIdRef.current++);
      }
    };
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [palette, reducedMotion, scheduleCleanup, spawnBurst]);

  useEffect(() => () => {
    for (const id of cleanupTimersRef.current) window.clearTimeout(id);
    cleanupTimersRef.current.clear();
    if (flyerHideRef.current != null) window.clearTimeout(flyerHideRef.current);
  }, []);

  return (
    <div className={`theme-ix-overlay is-palette-${palette} is-fx-${fxMode}`}>
      {/* 主题专属可点击飞行彩蛋（水墨仙鹤 / 星穹流星） */}
      {flyerVisible && (
        <button
          key={flyerKey}
          type="button"
          tabIndex={-1}
          className={`theme-ix-flyer is-${palette}`}
          title={`点击捕捉：${meta.flyerLabel}`}
          aria-label={meta.flyerLabel}
          onClick={(event) => {
            event.stopPropagation();
            setFlyerVisible(false);
            onFlyerClick(event.clientX, event.clientY, meta.flyerCatchWish);
          }}
        >
          {palette === 'ink' && (
            <svg className="theme-ix-flyer-svg is-crane" viewBox="0 0 92 52" fill="none">
              <path d="M10 34 C24 30, 38 28, 52 27 C64 26, 74 22, 82 17 L88 18 L80 22 C72 28, 60 32, 46 34 C32 36, 20 38, 10 34 Z" fill="currentColor" opacity="0.92" />
              <path className="ix-crane-wing" d="M36 28 C28 14, 18 7, 12 6 C24 10, 40 16, 52 26 Z" fill="currentColor" opacity="0.86" />
              <path d="M44 31 C36 40, 26 46, 18 48 C30 43, 42 38, 52 31 Z" fill="currentColor" opacity="0.58" />
              <circle cx="80" cy="17.5" r="2.2" fill="#9b2c25" />
            </svg>
          )}
          {palette === 'starlight' && (
            <span className="theme-ix-comet is-starlight">
              <i className="theme-ix-comet-tail" />
              <i className="theme-ix-comet-head">✦</i>
            </span>
          )}
          {palette === 'prayer' && (
            <svg className="theme-ix-flyer-svg is-feather" viewBox="0 0 84 44" fill="none">
              <path d="M8 32 C24 24, 46 14, 76 10 C64 22, 48 31, 24 34 Z" fill="#fff6df" opacity="0.94" />
              <path d="M10 31 C28 24, 48 16, 75 10" stroke="#efc67a" strokeWidth="1.6" strokeLinecap="round" />
              <path d="M36 22 C40 16, 46 13, 52 12 M48 24 C53 21, 60 18, 66 15" stroke="#dfb064" strokeWidth="1" opacity="0.72" />
              <circle cx="76" cy="10" r="2.6" fill="#efc67a" />
            </svg>
          )}
        </button>
      )}

      {/* 淡墨涟漪层 */}
      {ripples.length > 0 && (
        <div className="theme-ix-ripple-layer" aria-hidden="true">
          {ripples.map((r) => (
            <span
              key={r.id}
              className="theme-ix-water-ripple is-ink"
              style={{ left: r.x, top: r.y }}
            >
              <i className="theme-ix-ripple-ring is-outer" />
              <i className="theme-ix-ripple-ring is-inner" />
            </span>
          ))}
        </div>
      )}

      {/* 爆发墨点粒子层（播完自动清空） */}
      {particles.length > 0 && (
        <div className="theme-ix-burst-layer" aria-hidden="true">
          {particles.map((p) => (
            <span
              key={p.id}
              className="theme-ix-burst-particle is-drop"
              style={{
                left: p.x,
                top: p.y,
                color: p.color,
                ['--dx' as string]: `${p.dx.toFixed(1)}px`,
                ['--dy' as string]: `${p.dy.toFixed(1)}px`,
                ['--rot' as string]: `${p.rot}deg`,
                ['--scale' as string]: p.scale.toFixed(2),
                animationDelay: `${p.delay}ms`,
              }}
            >
              {p.glyph}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

interface ThemeInteractiveSidebarCardProps {
  palette: PoeticPalette;
  fxMode: ThemeFxIntensity;
  onCycleFxMode: () => void;
  onTriggerBurst: (x: number, y: number, wish: string) => void;
  onSummonFlyer: (notice: string) => void;
}

/**
 * 东方水墨互动挂件卡片：
 * - 朱砂方印点击触发落墨涟漪与雅句
 * - 3 枚互动胶囊（落墨 / 烟岚档位 / 召唤飞鹤）
 */
export function ThemeInteractiveSidebarCard({
  palette,
  fxMode,
  onCycleFxMode,
  onTriggerBurst,
  onSummonFlyer,
}: ThemeInteractiveSidebarCardProps) {
  const meta = POETIC_THEMES[palette];
  const [animating, setAnimating] = useState(false);
  const [wishIndex, setWishIndex] = useState(0);
  const animTimerRef = useRef<number | null>(null);
  const currentModeInfo = meta.modeLabels[fxMode];

  useEffect(() => () => {
    if (animTimerRef.current != null) window.clearTimeout(animTimerRef.current);
  }, []);

  const handleTapToy = (event: MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const nextIdx = (wishIndex + 1) % meta.wishes.length;
    setWishIndex(nextIdx);
    setAnimating(false);
    window.requestAnimationFrame(() => setAnimating(true));
    if (animTimerRef.current != null) window.clearTimeout(animTimerRef.current);
    animTimerRef.current = window.setTimeout(() => setAnimating(false), 620);
    onTriggerBurst(rect.left + rect.width / 2, rect.top + rect.height / 2, meta.wishes[nextIdx]);
  };

  return (
    <div className={`theme-ix-sidebar-card is-${palette}`} role="region" aria-label={`${meta.title} 主题互动挂件`}>
      <div className="theme-ix-sidebar-top">
        <button
          type="button"
          className={`theme-ix-toy-btn${animating ? ' is-active' : ''}`}
          onClick={handleTapToy}
          title={meta.toyTitle}
          aria-label={meta.toyTitle}
        >
          {palette === 'ink' && (
            <svg viewBox="0 0 40 44" fill="none">
              <rect x="7" y="9" width="26" height="26" rx="3.5" fill="#9b2c25" opacity="0.92" />
              <rect x="9.5" y="11.5" width="21" height="21" rx="2" stroke="#f5f3ee" strokeWidth="1.2" opacity="0.86" />
              <text x="20" y="27.5" textAnchor="middle" fill="#f5f3ee" fontSize="15" fontWeight="700" fontFamily="serif">墨</text>
            </svg>
          )}
          {palette === 'starlight' && (
            <svg viewBox="0 0 40 44" fill="none">
              <circle cx="20" cy="22" r="14" stroke="currentColor" strokeWidth="1.35" opacity="0.85" />
              <ellipse cx="20" cy="22" rx="14" ry="6" stroke="currentColor" strokeWidth="1.15" opacity="0.68" transform="rotate(-24 20 22)" />
              <ellipse cx="20" cy="22" rx="6" ry="14" stroke="currentColor" strokeWidth="1.15" opacity="0.58" transform="rotate(-24 20 22)" />
              <path d="M20 14 L21.8 20.2 L28 22 L21.8 23.8 L20 30 L18.2 23.8 L12 22 L18.2 20.2 Z" fill="var(--theme-seal-accent)" />
            </svg>
          )}
          {palette === 'prayer' && (
            <svg viewBox="0 0 40 44" fill="none">
              {/* 鎏金冠冕弧 + 素白花瓣 + 朱红流苏 */}
              <path d="M9 19 C13 9, 27 9, 31 19" stroke="#dfb064" strokeWidth="1.8" strokeLinecap="round" />
              <path d="M20 7 L22 13 L28 11 L24 16 L20 14 L16 16 L12 11 L18 13 Z" fill="#efc67a" />
              <circle cx="20" cy="22" r="5" fill="#fffaf2" stroke="#dfb064" strokeWidth="1.2" />
              <circle cx="20" cy="22" r="1.8" fill="#dfb064" />
              <line x1="20" y1="27.5" x2="20" y2="33" stroke="#dfb064" strokeWidth="1.3" />
              <path d="M17.5 33 L22.5 33 L21.5 39.5 L18.5 39.5 Z" fill="#c4474e" opacity="0.92" />
            </svg>
          )}
        </button>

        <div className="theme-ix-sidebar-copy">
          <span className="theme-ix-sidebar-badge">{meta.badge}</span>
          <strong>{meta.title}</strong>
        </div>
      </div>

      <div className="theme-ix-sidebar-controls">
        <button
          type="button"
          className="theme-ix-pill"
          onClick={handleTapToy}
          title={meta.burstTitle}
        >
          {meta.burstLabel}
        </button>
        <button
          type="button"
          className="theme-ix-pill"
          onClick={onCycleFxMode}
          title={`当前：${currentModeInfo.label}，点击切换氛围档位`}
        >
          ✦ {currentModeInfo.short}
        </button>
        <button
          type="button"
          className="theme-ix-pill"
          onClick={() => onSummonFlyer(meta.summonNotice)}
          title={meta.summonTitle}
        >
          {meta.summonLabel}
        </button>
      </div>
    </div>
  );
}
