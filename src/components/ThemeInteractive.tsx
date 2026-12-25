import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import type { ThemePalette } from '../themePalettes';
import { ambientRainAudio } from '../utils/ambientRainAudio';
import './ThemeInteractive.css';

export type PoeticPalette = Exclude<ThemePalette, 'classic' | 'christmas'>;
export type ThemeFxIntensity = 'normal' | 'vivid' | 'calm';

export function isPoeticInteractivePalette(palette: ThemePalette): palette is PoeticPalette {
  return palette !== 'classic' && palette !== 'christmas';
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
  burstKind: 'petal' | 'snow' | 'leaf' | 'drop' | 'firefly' | 'prism' | 'star';
}

const POETIC_THEMES: Record<PoeticPalette, ThemeInteractiveMeta> = {
  sakura: {
    badge: '和风物语',
    title: '樱吹雪',
    toyTitle: '轻触玻璃风铃 · 摇落一阵樱吹雪',
    burstLabel: '🌸 落樱',
    burstTitle: '刮起一阵漫天樱花雨并抽取春日签文',
    summonLabel: '🦋 蝶影',
    summonTitle: '召唤一只柔粉凤蝶翩跹掠过（点击有惊喜）',
    summonNotice: '🦋 一只春樱凤蝶正翩跹飞来，点住它撒落花瓣！',
    flyerLabel: '春樱凤蝶彩蛋',
    flyerCatchWish: '🌸 捉住春风里的樱色蝶影啦，愿你今天也有好心情！',
    modeLabels: {
      normal: { label: '轻风拂樱', short: '轻风' },
      vivid: { label: '满开吹雪', short: '满开' },
      calm: { label: '静谧花影', short: '静影' },
    },
    wishes: [
      '风铃轻响，今晚选一部温柔的片子慢慢看吧',
      '樱花下落的速度是每秒五厘米，别急，好片值得细品',
      '一阵柔粉花吹雪拂过你的私人片库',
      '春风十里，不如窝在屏幕前看一场心动的电影',
      '和纸微暖，落樱无声，祝你此刻自在安然',
    ],
    burstColors: ['#ff9bc0', '#ffc4da', '#f472b6', '#ffe4ef', '#f9a8d4'],
    burstGlyphs: ['❀', '✿', '✦'],
    burstKind: 'petal',
  },
  snow: {
    badge: '冬日晴雪',
    title: '霜雪初霁',
    toyTitle: '轻摇水晶雪球 · 绽放满屏冰晶',
    burstLabel: '❄️ 雪球',
    burstTitle: '摇晃雪花球，落下漫天冰晶雪花',
    summonLabel: '🕊️ 雪雀',
    summonTitle: '召唤北海道雪之妖精（长尾山雀）飞过屏幕',
    summonNotice: '🕊️ 一只圆滚滚的雪之妖精正扑扇翅膀飞来，快点击互动！',
    flyerLabel: '雪之妖精彩蛋',
    flyerCatchWish: '❄️ 雪之妖精抖落了一身清甜雪花，祝你冬日晴朗！',
    modeLabels: {
      normal: { label: '细雪轻扬', short: '细雪' },
      vivid: { label: '鹅毛飞雪', short: '大雪' },
      calm: { label: '冰川晴霁', short: '晴霁' },
    },
    wishes: [
      '窗外霜雪初霁，室内光影正好，挑一部大片吧',
      '水晶球里的雪落下来了，祝你心里永远有一片晴空',
      '冰川雾蓝配一杯热茶，最适合静静整理收藏',
      '每一片雪花都是独一无二的，就像你珍藏的每一帧画面',
      '寒风挡在窗外，这里是只属于你的温暖放映室',
    ],
    burstColors: ['#9ad8ff', '#d8f1ff', '#6ebcf5', '#ffffff', '#b8e4ff'],
    burstGlyphs: ['❄', '❅', '❆', '✦'],
    burstKind: 'snow',
  },
  maple: {
    badge: '秋日慢光',
    title: '秋枫晚照',
    toyTitle: '轻拨红枫叶 · 卷起一阵晚风红叶雨',
    burstLabel: '🍁 枫雨',
    burstTitle: '阵风卷起满屏金红晚枫',
    summonLabel: '🏮 天灯',
    summonTitle: '放飞一盏秋夜祈愿孔明灯缓缓升空',
    summonNotice: '🏮 一盏暖金色秋夜天灯正缓缓升起，点击即可许愿！',
    flyerLabel: '秋夜孔明灯彩蛋',
    flyerCatchWish: '🏮 孔明灯载着你的心愿升入晚霞，愿岁岁安暖！',
    modeLabels: {
      normal: { label: '晚风红叶', short: '晚风' },
      vivid: { label: '满山秋枫', short: '红林' },
      calm: { label: '暖茶静照', short: '暖茶' },
    },
    wishes: [
      '夕阳把枫叶染成琥珀色，今晚适合重温一部经典老片',
      '秋风掠过枝头，带来满屏暖茶般惬意的余晖',
      '慢下来，把喜欢的故事一帧一帧留在这个秋天',
      '红叶翻飞，片单常满，愿你每晚都有好梦',
      '落日熔金，一壶热茶配一部好剧刚刚好',
    ],
    burstColors: ['#f97316', '#ef4444', '#fbbf24', '#fb923c', '#fde68a'],
    burstGlyphs: ['🍁', '🍂', '✦'],
    burstKind: 'leaf',
  },
  rain: {
    badge: '听雨闲居',
    title: '青雨听檐',
    toyTitle: '轻转青色油纸伞 · 甩落满屏雨滴涟漪',
    burstLabel: '💧 涟漪',
    burstTitle: '落下几滴青雨荡开水波涟漪（点击空白处也能触发！）',
    summonLabel: '🎧 听雨',
    summonTitle: '开关纯 Web Audio 合成窗外细雨白噪音（播放音乐时自动静音）',
    summonNotice: '',
    flyerLabel: '',
    flyerCatchWish: '',
    modeLabels: {
      normal: { label: '烟雨细丝', short: '细雨' },
      vivid: { label: '青檐骤雨', short: '骤雨' },
      calm: { label: '雨霁微岚', short: '微岚' },
    },
    wishes: [
      '雨打青檐声声慢，点击页面空白处还能荡开水波涟漪哦',
      '天青色等烟雨，而你的私人书架与片单一直在等你',
      '听着窗外淅沥细雨读几章小说，是难得的偷闲时刻',
      '一滴青雨落进水面，把白天的喧嚣都轻轻抹平了',
      '烟雨朦胧时，把音量调轻一点，享受独处的安静',
    ],
    burstColors: ['#8ce0da', '#5eead4', '#99f6e4', '#d9f9f6', '#38bdf8'],
    burstGlyphs: ['💧', '◦', '✦'],
    burstKind: 'drop',
  },
  firefly: {
    badge: '夏夜星火',
    title: '夏夜流萤',
    toyTitle: '轻摇流萤玻璃罐 · 放出满罐暖金萤火',
    burstLabel: '✨ 放萤',
    burstTitle: '打开玻璃罐放出漫天流萤',
    summonLabel: '🌠 流星',
    summonTitle: '召唤一颗夏夜碎金流星划过天际',
    summonNotice: '🌠 一颗金色夏夜流星正划过夜空，快点它许愿！',
    flyerLabel: '夏夜流星彩蛋',
    flyerCatchWish: '✨ 抓住夏夜流星啦！愿你所有的念想都闪闪发光！',
    modeLabels: {
      normal: { label: '流萤追光', short: '追光' },
      vivid: { label: '萤海漫天', short: '萤海' },
      calm: { label: '静夜微火', short: '漫游' },
    },
    wishes: [
      '流萤罐打开啦——移动鼠标试试，萤火虫会轻轻聚到光标旁哦',
      '深靛夏夜里，微弱却坚定的光点为你守着整座媒体库',
      '摇一把蒲扇，伴着流萤挑一部压箱底的好电影吧',
      '有些画面像夏夜萤火一样，隔了很久依然在记忆里发亮',
      '星河微凉，萤火微暖，今晚不必急着睡',
    ],
    burstColors: ['#fff0a8', '#facc15', '#fde047', '#fef9c3', '#fbbf24'],
    burstGlyphs: ['✦', '✧', '•'],
    burstKind: 'firefly',
  },
  aurora: {
    badge: '极夜星穹',
    title: '极光汐语',
    toyTitle: '轻转极地棱晶 · 折射青紫极光星尘',
    burstLabel: '✨ 折光',
    burstTitle: '折射一束青紫极光冰晶星尘',
    summonLabel: '☄️ 彗星',
    summonTitle: '召唤一颗极地冰晶彗星划过天际（点击许愿）',
    summonNotice: '☄️ 极夜彗星正拖着青紫冰尾掠过天际，快点它许愿！',
    flyerLabel: '极夜彗星彩蛋',
    flyerCatchWish: '🌌 捕捉到极夜彗星！愿极光般绚烂的好运常伴左右！',
    modeLabels: {
      normal: { label: '极光汐流', short: '汐光' },
      vivid: { label: '极夜绚幕', short: '绚幕' },
      calm: { label: '冰海星眠', short: '星眠' },
    },
    wishes: [
      '北纬六十六度的极光正穿过你的屏幕，今夜宜看科幻大片',
      '青碧与紫罗兰交织的光幕下，每一部收藏都像一颗行星',
      '捕捉极夜彗星的人，据说片单永远不会踩雷',
      '宇宙很大，但属于你的私人影院此刻就在眼前',
      '极光无声流动，愿你在光影里找到短暂逃离现实的片刻',
    ],
    burstColors: ['#36e2c8', '#b894ff', '#67e8f9', '#d8b4fe', '#ffffff'],
    burstGlyphs: ['✦', '❖', '✧'],
    burstKind: 'prism',
  },
  arina: {
    badge: '舞台星芒',
    title: '有菜星光',
    toyTitle: '挥舞星光应援棒 · 绽放粉金舞台闪粉',
    burstLabel: '💖 应援',
    burstTitle: '挥舞应援棒，释放粉金星芒与爱心闪粉',
    summonLabel: '🌟 星河',
    summonTitle: '召唤一道粉金舞台星河掠过屏幕',
    summonNotice: '🌟 舞台星光流星正在划过，点中它触发全场安可烟花！',
    flyerLabel: '舞台星光彩蛋',
    flyerCatchWish: '💖 全场安可欢呼！愿你的热爱永远熠熠生辉！',
    modeLabels: {
      normal: { label: '珍珠柔粉', short: '柔粉' },
      vivid: { label: '璀璨星雨', short: '璀璨' },
      calm: { label: '静谧星光', short: '静光' },
    },
    wishes: [
      '挥起粉金应援棒，今晚的主角光环已为你点亮！',
      '珍珠柔粉配舞台星芒，连整理片库都自带闪耀滤镜',
      '把最喜欢的画面藏在专属角落，随时打开都能心动',
      '全场灯光就绪，欢迎回到你的闪耀私人舞台',
      '星光不问赶路人，今晚好好犒劳一下自己吧',
    ],
    burstColors: ['#ff8fb8', '#ffe0b5', '#f472b6', '#ffffff', '#fbcfe8'],
    burstGlyphs: ['✦', '♥', '✧'],
    burstKind: 'star',
  },
  cinema: {
    badge: '35mm 放映室',
    title: '胶片放映室',
    toyTitle: '轻转 35mm 电影胶片盘 · 放映光影签文',
    burstLabel: '🎞️ 打板',
    burstTitle: '打板开映！绽放暖钨金光斑并抽取影迷金句',
    summonLabel: '📽️ 胶片',
    summonTitle: '召唤一条 35mm 经典胶片带缓缓掠过银幕',
    summonNotice: '📽️ 35mm 胶片带正在走片，点中它抓拍精彩一帧！',
    flyerLabel: '35mm 胶片带彩蛋',
    flyerCatchWish: '🎞️ 咔嚓！定格黄金一帧，今晚的私人首映正式开场！',
    modeLabels: {
      normal: { label: '暖钨放映', short: '钨丝' },
      vivid: { label: '影厅盛映', short: '盛映' },
      calm: { label: '暗房静观', short: '暗房' },
    },
    wishes: [
      'Action！第 1 镜第 1 次，今晚的私人首映正式开场',
      '24 帧每秒的真理，都在你珍藏的本地片库里',
      '熄灯、拉幕、起光，好电影值得被认真对待',
      '胶片会泛黄，但当年让你心动的镜头永远鲜活',
      '不需要会员、没有广告，这间放映室永远只听你的',
    ],
    burstColors: ['#f0b35a', '#ffe2a8', '#e07a47', '#ffffff', '#fbbf24'],
    burstGlyphs: ['✦', '❖', '▬'],
    burstKind: 'prism',
  },
  twilight: {
    badge: '逢魔时刻',
    title: '云端黄昏',
    toyTitle: '轻触云端新月 · 唤起逢魔时刻双色星雨',
    burstLabel: '☁️ 霞光',
    burstTitle: '绽放玫瑰金与天青双色暮光星尘（点空白处也能点亮微星）',
    summonLabel: '☄️ 裂星',
    summonTitle: '召唤赤青双尾分裂彗星划过黄昏天际',
    summonNotice: '☄️ 逢魔时刻的双尾彗星正划过云海，快点它许愿！',
    flyerLabel: '逢魔双尾彗星彩蛋',
    flyerCatchWish: '🌠 在黄昏与黑夜交界处抓住了分裂彗星，愿你不错过任何美好！',
    modeLabels: {
      normal: { label: '逢魔微霞', short: '逢魔' },
      vivid: { label: '盛夏绚霞', short: '绚霞' },
      calm: { label: '晴空云海', short: '晴空' },
    },
    wishes: [
      '白昼与黑夜交汇的逢魔时刻，最适合看一场浪漫的电影',
      '抬头看，盛夏积雨云背后正藏着一道玫瑰金色的晚霞',
      '点击页面空白处，指尖也能点亮一颗黄昏微星哦',
      '重要的人和喜欢的片子，都不能忘记名字',
      '就算阴雨连绵，打开这里就有一片晴朗的云端天空',
    ],
    burstColors: ['#ff9c7a', '#79c8ff', '#ffd6c2', '#c4b5fd', '#ffffff'],
    burstGlyphs: ['✦', '✧', '⋆'],
    burstKind: 'star',
  },
  ink: {
    badge: '千里江山',
    title: '东方水墨',
    toyTitle: '轻落朱砂篆印 · 宣纸晕染墨韵涟漪',
    burstLabel: '🖌️ 落墨',
    burstTitle: '盖印落墨，荡开水墨涟漪与泥金微点（点空白处也能落墨晕染）',
    summonLabel: '🦢 飞鹤',
    summonTitle: '召唤一只水墨丹顶仙鹤振翅掠过远山长空',
    summonNotice: '🦢 一只水墨仙鹤正掠过千里江山，点住它收获雅句！',
    flyerLabel: '水墨飞鹤彩蛋',
    flyerCatchWish: '🖌️ 鹤影惊墨，泥金满卷！愿你清欢常在、万事顺意！',
    modeLabels: {
      normal: { label: '淡墨山岚', short: '墨韵' },
      vivid: { label: '青绿描金', short: '青绿' },
      calm: { label: '宣纸留白', short: '留白' },
    },
    wishes: [
      '宣纸留白处，最宜静读一卷好书或细品一帧慢镜',
      '点击页面空白处，毛笔轻点般荡开一圈淡墨晕染',
      '一抹朱砂印，半卷青山色，把浮躁留在窗外',
      '青绿山水配清茶一盏，此刻时光皆归你所有',
      '落墨无声，山河入怀，愿今晚好梦相随',
    ],
    burstColors: ['#e5c16c', '#58c4b8', '#b83227', '#d4d0c5', '#f5e1a4'],
    burstGlyphs: ['✦', '◦', '❖'],
    burstKind: 'drop',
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
 * 全部 10 套诗意/风格主题统一前景互动层：
 * - 零点击阻塞（pointer-events: none，仅飞行彩蛋本体可点）
 * - 突发粒子 / 水波与墨韵涟漪播完自动销毁 DOM
 * - 夏夜流萤模式下提供 6 颗零 React 重渲染的光标追随萤火虫
 * - 青雨听檐 / 东方水墨 / 樱吹雪 / 云端黄昏点击空白处自动触发微互动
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
  const fireflyRefs = useRef<Array<HTMLSpanElement | null>>([]);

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

  const hasFlyer = palette !== 'rain';

  const launchFlyer = useCallback(() => {
    if (!hasFlyer || reducedMotion) return;
    setFlyerKey((k) => k + 1);
    setFlyerVisible(true);
    if (flyerHideRef.current != null) window.clearTimeout(flyerHideRef.current);
    const duration = palette === 'aurora' || palette === 'firefly' || palette === 'arina' || palette === 'twilight' ? 5400 : 10800;
    flyerHideRef.current = window.setTimeout(() => {
      setFlyerVisible(false);
      flyerHideRef.current = null;
    }, duration);
  }, [hasFlyer, palette, reducedMotion]);

  // 切换主题时重置短暂特效，并偶发一次诗意掠影（calm 模式不自动打扰）
  useEffect(() => {
    setParticles([]);
    setRipples([]);
    setFlyerVisible(false);
    if (!hasFlyer || reducedMotion || fxMode === 'calm') return undefined;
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
  }, [palette, fxMode, hasFlyer, launchFlyer, reducedMotion]);

  // 手动召唤彩蛋飞行物
  useEffect(() => {
    if (summonRunId > 0) launchFlyer();
  }, [summonRunId, launchFlyer]);

  // 触发一次爆发特效（青雨/水墨主题叠加水波/墨韵涟漪，其余触发专属主题粒子雨）
  const spawnBurst = useCallback((originX: number, originY: number, count: number, seedId: number) => {
    if (reducedMotion) return;
    if (palette === 'rain' || palette === 'ink') {
      const ids = [nextRippleIdRef.current++, nextRippleIdRef.current++, nextRippleIdRef.current++];
      const batch: WaterRipple[] = [
        { id: ids[0], x: originX, y: originY },
        { id: ids[1], x: originX + (Math.random() - 0.5) * 90, y: originY + (Math.random() - 0.5) * 60 },
        { id: ids[2], x: originX + (Math.random() - 0.5) * 110, y: originY + (Math.random() - 0.5) * 70 },
      ];
      setRipples((prev) => [...prev.slice(-4), ...batch]);
      scheduleCleanup(() => {
        setRipples((prev) => prev.filter((item) => !ids.includes(item.id)));
      }, 1250);
    }

    const batch: BurstParticle[] = Array.from({ length: count }, (_, i) => {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.42;
      const dist = (count <= 6 ? 26 : 64) + Math.random() * (count <= 6 ? 48 : 165);
      return {
        id: seedId * 100 + i,
        x: originX,
        y: originY,
        dx: Math.cos(angle) * dist,
        dy: Math.sin(angle) * dist - (palette === 'firefly' ? 52 : 34),
        rot: Math.round((Math.random() - 0.5) * 380),
        scale: (count <= 6 ? 0.65 : 0.78) + Math.random() * 0.68,
        color: meta.burstColors[i % meta.burstColors.length],
        glyph: meta.burstGlyphs[i % meta.burstGlyphs.length],
        delay: Math.round(Math.random() * 85),
      };
    });
    const batchIds = new Set(batch.map((item) => item.id));
    setParticles((prev) => (count <= 6 ? [...prev.slice(-30), ...batch] : batch));
    scheduleCleanup(() => {
      setParticles((prev) => prev.filter((item) => !batchIds.has(item.id)));
    }, 1820);
  }, [meta.burstColors, meta.burstGlyphs, palette, reducedMotion, scheduleCleanup]);

  useEffect(() => {
    if (!burstRequest) return;
    const x = burstRequest.x ?? window.innerWidth * 0.5;
    const y = burstRequest.y ?? window.innerHeight * 0.44;
    spawnBurst(x, y, palette === 'rain' ? 14 : 24, burstRequest.id);
  }, [burstRequest, palette, spawnBurst]);

  // 点击页面空白处微互动：青雨荡水波、东方水墨晕淡墨、樱吹雪撒花瓣、云端黄昏点微星（严格避开可交互控件）
  useEffect(() => {
    if (reducedMotion || (palette !== 'rain' && palette !== 'sakura' && palette !== 'twilight' && palette !== 'ink')) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || isInteractiveTarget(event.target)) return;
      if (palette === 'rain' || palette === 'ink') {
        const id = nextRippleIdRef.current++;
        setRipples((prev) => [...prev.slice(-4), { id, x: event.clientX, y: event.clientY }]);
        scheduleCleanup(() => {
          setRipples((prev) => prev.filter((item) => item.id !== id));
        }, 1200);
      } else if (palette === 'sakura' || palette === 'twilight') {
        spawnBurst(event.clientX, event.clientY, 5, miniBurstIdRef.current++);
      }
    };
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [palette, reducedMotion, scheduleCleanup, spawnBurst]);

  // 夏夜流萤：6 颗轻柔追随光标的萤火虫（直接写 transform，0 React 重渲染，calm 模式停用）
  const fireflyChaseEnabled = palette === 'firefly' && fxMode !== 'calm' && !reducedMotion;
  useEffect(() => {
    if (!fireflyChaseEnabled) return undefined;
    const count = 6;
    const width = window.innerWidth;
    const height = window.innerHeight;
    let pointerX = width * 0.55;
    let pointerY = height * 0.45;
    let lastMoveAt = 0;

    const bugs = Array.from({ length: count }, (_, i) => ({
      x: width * (0.2 + i * 0.12),
      y: height * (0.28 + (i % 3) * 0.2),
      vx: 0,
      vy: 0,
      orbitR: 26 + i * 11,
      speed: 0.0012 + i * 0.00028,
      phase: i * 1.15,
      ease: 0.025 + i * 0.006,
    }));

    const onPointerMove = (event: PointerEvent) => {
      pointerX = event.clientX;
      pointerY = event.clientY;
      lastMoveAt = performance.now();
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    let rafId = 0;
    const tick = (now: number) => {
      const chasing = now - lastMoveAt < 2600 && lastMoveAt > 0;
      const w = window.innerWidth;
      const h = window.innerHeight;
      for (let i = 0; i < bugs.length; i++) {
        const b = bugs[i];
        const angle = now * b.speed + b.phase;
        const targetX = chasing
          ? pointerX + Math.cos(angle * 1.8) * b.orbitR
          : w * (0.18 + (i / (count - 1)) * 0.64) + Math.cos(angle) * 70;
        const targetY = chasing
          ? pointerY + Math.sin(angle * 1.5) * b.orbitR
          : h * (0.26 + ((i % 3) * 0.22)) + Math.sin(angle * 1.25) * 48;

        b.vx = (b.vx + (targetX - b.x) * b.ease) * 0.82;
        b.vy = (b.vy + (targetY - b.y) * b.ease) * 0.82;
        b.x += b.vx;
        b.y += b.vy;

        const el = fireflyRefs.current[i];
        if (el) {
          const glow = 0.45 + 0.55 * Math.abs(Math.sin(now * 0.0022 + b.phase));
          el.style.transform = `translate3d(${b.x.toFixed(1)}px, ${b.y.toFixed(1)}px, 0) scale(${(0.8 + glow * 0.45).toFixed(2)})`;
          el.style.opacity = glow.toFixed(2);
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.cancelAnimationFrame(rafId);
    };
  }, [fireflyChaseEnabled]);

  useEffect(() => () => {
    for (const id of cleanupTimersRef.current) window.clearTimeout(id);
    cleanupTimersRef.current.clear();
    if (flyerHideRef.current != null) window.clearTimeout(flyerHideRef.current);
  }, []);

  return (
    <div className={`theme-ix-overlay is-palette-${palette} is-fx-${fxMode}`}>
      {/* 主题专属轻巧顶栏檐饰（零点击遮挡） */}
      {palette === 'sakura' && (
        <div className="theme-ix-eaves-chimes" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <span key={i} className={`theme-ix-chime is-c${i + 1}`}>
              <i className="theme-ix-chime-dome" />
              <i className="theme-ix-chime-strip" />
            </span>
          ))}
        </div>
      )}
      {palette === 'cinema' && <div className="theme-ix-eaves-film" aria-hidden="true" />}

      {/* 主题专属可点击飞行彩蛋（蝴蝶 / 雪雀 / 孔明灯 / 胶片 / 仙鹤 / 彗星流星） */}
      {flyerVisible && hasFlyer && (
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
          {palette === 'sakura' && (
            <svg className="theme-ix-flyer-svg is-butterfly" viewBox="0 0 64 48" fill="none">
              <path className="ix-wing-l" d="M31 24 C18 6, 4 10, 8 24 C10 31, 20 32, 31 27 Z" fill="#ff9bc0" opacity="0.9" />
              <path className="ix-wing-r" d="M33 24 C46 6, 60 10, 56 24 C54 31, 44 32, 33 27 Z" fill="#ffc4da" opacity="0.92" />
              <path d="M31 27 C21 31, 14 40, 21 43 C26 44, 30 36, 31 29 Z" fill="#f472b6" opacity="0.82" />
              <path d="M33 27 C43 31, 50 40, 43 43 C38 44, 34 36, 33 29 Z" fill="#f9a8d4" opacity="0.82" />
              <ellipse cx="32" cy="26" rx="2.1" ry="8.5" fill="#7c2d54" />
            </svg>
          )}
          {palette === 'snow' && (
            <svg className="theme-ix-flyer-svg is-snowbird" viewBox="0 0 76 48" fill="none">
              {/* 雪之妖精：圆滚滚的白团子长尾山雀 */}
              <path d="M12 24 L2 21 L6 27 Z" fill="#64748b" />
              <ellipse cx="36" cy="25" rx="17" ry="13.5" fill="#ffffff" />
              <path className="ix-bird-wing" d="M26 20 C31 11, 44 13, 47 23 C40 25, 31 25, 26 20 Z" fill="#cbd5e1" />
              <circle cx="48" cy="22" r="1.9" fill="#0f172a" />
              <path d="M53 23 L58 24.5 L53 26 Z" fill="#f59e0b" />
              <circle cx="45" cy="26" r="2.2" fill="#fda4af" opacity="0.6" />
            </svg>
          )}
          {palette === 'maple' && (
            <svg className="theme-ix-flyer-svg is-lantern" viewBox="0 0 56 72" fill="none">
              <defs>
                <radialGradient id="ix-lantern-glow" cx="50%" cy="62%" r="55%">
                  <stop offset="0%" stopColor="#fff7cc" />
                  <stop offset="55%" stopColor="#fb923c" />
                  <stop offset="100%" stopColor="#c2410c" />
                </radialGradient>
              </defs>
              <path d="M14 14 C18 4, 38 4, 42 14 L46 46 C44 54, 12 54, 10 46 Z" fill="url(#ix-lantern-glow)" opacity="0.94" />
              <ellipse cx="28" cy="49" rx="11" ry="3.6" fill="#7c2d12" opacity="0.72" />
              <circle cx="28" cy="46" r="4.5" fill="#fef08a" />
              <path d="M28 53 L28 66" stroke="#fbbf24" strokeWidth="1.4" opacity="0.75" />
            </svg>
          )}
          {(palette === 'firefly' || palette === 'aurora' || palette === 'arina') && (
            <span className={`theme-ix-comet is-${palette}`}>
              <i className="theme-ix-comet-tail" />
              <i className="theme-ix-comet-head">✦</i>
            </span>
          )}
          {palette === 'twilight' && (
            <span className="theme-ix-comet is-twilight">
              <i className="theme-ix-comet-tail" />
              <i className="theme-ix-comet-split" />
              <i className="theme-ix-comet-head">✦</i>
            </span>
          )}
          {palette === 'cinema' && (
            <svg className="theme-ix-flyer-svg is-filmstrip" viewBox="0 0 132 46" fill="none">
              <rect x="2" y="4" width="128" height="38" rx="4" fill="#1b140f" stroke="#f0b35a" strokeWidth="1.6" opacity="0.92" />
              <rect x="10" y="13" width="28" height="20" rx="2" fill="#f0b35a" opacity="0.28" stroke="#f0b35a" strokeWidth="1" />
              <rect x="52" y="13" width="28" height="20" rx="2" fill="#e07a47" opacity="0.34" stroke="#f0b35a" strokeWidth="1" />
              <rect x="94" y="13" width="28" height="20" rx="2" fill="#f0b35a" opacity="0.28" stroke="#f0b35a" strokeWidth="1" />
              {[8, 22, 36, 50, 64, 78, 92, 106, 120].map((x) => (
                <g key={x} fill="#f0b35a" opacity="0.82">
                  <rect x={x} y="6.5" width="4" height="3" rx="0.6" />
                  <rect x={x} y="36.5" width="4" height="3" rx="0.6" />
                </g>
              ))}
            </svg>
          )}
          {palette === 'ink' && (
            <svg className="theme-ix-flyer-svg is-crane" viewBox="0 0 92 52" fill="none">
              <path d="M10 34 C24 30, 38 28, 52 27 C64 26, 74 22, 82 17 L88 18 L80 22 C72 28, 60 32, 46 34 C32 36, 20 38, 10 34 Z" fill="currentColor" opacity="0.92" />
              <path className="ix-crane-wing" d="M36 28 C28 14, 18 7, 12 6 C24 10, 40 16, 52 26 Z" fill="currentColor" opacity="0.86" />
              <path d="M44 31 C36 40, 26 46, 18 48 C30 43, 42 38, 52 31 Z" fill="currentColor" opacity="0.58" />
              <circle cx="80" cy="17.5" r="2.2" fill="#b83227" />
            </svg>
          )}
        </button>
      )}

      {/* 夏夜流萤：光标追随萤火虫群 */}
      {fireflyChaseEnabled && (
        <div className="theme-ix-firefly-swarm" aria-hidden="true">
          {Array.from({ length: 6 }, (_, i) => (
            <span
              key={i}
              ref={(el) => { fireflyRefs.current[i] = el; }}
              className={`theme-ix-chaser-bug is-b${i + 1}`}
            />
          ))}
        </div>
      )}

      {/* 青雨听檐 / 东方水墨：水波与淡墨涟漪层 */}
      {ripples.length > 0 && (
        <div className="theme-ix-ripple-layer" aria-hidden="true">
          {ripples.map((r) => (
            <span
              key={r.id}
              className={`theme-ix-water-ripple${palette === 'ink' ? ' is-ink' : ''}`}
              style={{ left: r.x, top: r.y }}
            >
              <i className="theme-ix-ripple-ring is-outer" />
              <i className="theme-ix-ripple-ring is-inner" />
            </span>
          ))}
        </div>
      )}

      {/* 爆发粒子层（播完自动清空） */}
      {particles.length > 0 && (
        <div className="theme-ix-burst-layer" aria-hidden="true">
          {particles.map((p) => (
            <span
              key={p.id}
              className={`theme-ix-burst-particle is-${meta.burstKind}`}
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
  musicPlaying: boolean;
  onCycleFxMode: () => void;
  onTriggerBurst: (x: number, y: number, wish: string) => void;
  onSummonFlyer: (notice: string) => void;
  onNotify: (message: string, tone?: 'info' | 'success' | 'warning' | 'danger') => void;
}

/**
 * 侧边栏诗意主题专属互动小卡片（覆写全部 7 套诗意主题）：
 * - 专属 SVG 迷你互动玩具（风铃 / 水晶雪球 / 红枫叶 / 青油纸伞 / 流萤罐 / 极地棱晶 / 应援棒）
 * - 3 枚主题专属互动胶囊（粒子雨 / 氛围档位 / 召唤彩蛋或青雨白噪音）
 */
export function ThemeInteractiveSidebarCard({
  palette,
  fxMode,
  musicPlaying,
  onCycleFxMode,
  onTriggerBurst,
  onSummonFlyer,
  onNotify,
}: ThemeInteractiveSidebarCardProps) {
  const meta = POETIC_THEMES[palette];
  const [animating, setAnimating] = useState(false);
  const [wishIndex, setWishIndex] = useState(0);
  const [rainSoundOn, setRainSoundOn] = useState(false);
  const animTimerRef = useRef<number | null>(null);
  const currentModeInfo = meta.modeLabels[fxMode];

  // 切走青雨主题或卸载时自动平滑关闭雨声
  useEffect(() => {
    if (palette !== 'rain' && rainSoundOn) {
      ambientRainAudio.stop();
      setRainSoundOn(false);
    }
  }, [palette, rainSoundOn]);

  useEffect(() => () => {
    if (animTimerRef.current != null) window.clearTimeout(animTimerRef.current);
    ambientRainAudio.stop();
  }, []);

  // 播放本地音乐时自动柔和暂停雨声，避免声音打架；档位切换同步调节雨势明暗与音量
  useEffect(() => {
    if (palette !== 'rain' || !rainSoundOn) return;
    if (musicPlaying) {
      ambientRainAudio.stop();
    } else {
      ambientRainAudio.start(fxMode === 'vivid' ? 'heavy' : 'gentle');
    }
  }, [musicPlaying, palette, rainSoundOn, fxMode]);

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

  const handleThirdButton = () => {
    if (palette === 'rain') {
      if (rainSoundOn) {
        ambientRainAudio.stop();
        setRainSoundOn(false);
        onNotify('🔇 已轻柔关闭窗外雨声', 'info');
      } else {
        if (musicPlaying) {
          setRainSoundOn(true);
          onNotify('🌧️ 已开启听雨模式（当前正在播放音乐，暂停音乐后自动响起）', 'info');
        } else {
          const ok = ambientRainAudio.start(fxMode === 'vivid' ? 'heavy' : 'gentle');
          if (ok) {
            setRainSoundOn(true);
            onNotify('🌧️ 窗外细雨白噪音已开启，适合阅读与整理片库', 'info');
          } else {
            onNotify('当前环境暂不支持音频合成', 'warning');
          }
        }
      }
      return;
    }
    onSummonFlyer(meta.summonNotice);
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
          {palette === 'sakura' && (
            <svg viewBox="0 0 40 44" fill="none">
              <line x1="20" y1="2" x2="20" y2="9" stroke="currentColor" strokeWidth="1.5" opacity="0.65" />
              <path d="M9 21 C9 12, 31 12, 31 21 C31 25, 27 27, 20 27 C13 27, 9 25, 9 21 Z" fill="currentColor" opacity="0.22" stroke="currentColor" strokeWidth="1.5" />
              <circle cx="16" cy="18" r="2.2" fill="#ff9bc0" />
              <circle cx="24" cy="20" r="1.7" fill="#ffc4da" />
              <line x1="20" y1="22" x2="20" y2="30" stroke="currentColor" strokeWidth="1.3" />
              <rect x="16.5" y="30" width="7" height="12" rx="1.6" fill="#ff8fb8" opacity="0.88" />
            </svg>
          )}
          {palette === 'snow' && (
            <svg viewBox="0 0 40 44" fill="none">
              <circle cx="20" cy="19" r="14" fill="currentColor" opacity="0.16" stroke="currentColor" strokeWidth="1.5" />
              <path d="M20 11 L25 21 L15 21 Z" fill="#6ebcf5" opacity="0.88" />
              <circle cx="14" cy="14" r="1.4" fill="#ffffff" />
              <circle cx="25" cy="13" r="1.2" fill="#d8f1ff" />
              <circle cx="27" cy="21" r="1.1" fill="#ffffff" />
              <rect x="10" y="32" width="20" height="7" rx="3" fill="currentColor" opacity="0.72" />
            </svg>
          )}
          {palette === 'maple' && (
            <svg viewBox="0 0 40 44" fill="none">
              <path d="M20 5 L23 14 L31 10 L27 19 L36 22 L26 26 L29 33 L20 29 L11 33 L14 26 L4 22 L13 19 L9 10 L17 14 Z" fill="currentColor" opacity="0.9" />
              <path d="M20 29 L20 40" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          )}
          {palette === 'rain' && (
            <svg viewBox="0 0 40 44" fill="none">
              <path d="M6 22 C8 10, 32 10, 34 22 Z" fill="currentColor" opacity="0.28" stroke="currentColor" strokeWidth="1.6" />
              <path d="M20 8 L20 35 C20 38, 16 39, 15 36.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              <circle cx="11" cy="28" r="1.4" fill="#8ce0da" />
              <circle cx="29" cy="29" r="1.4" fill="#8ce0da" />
            </svg>
          )}
          {palette === 'firefly' && (
            <svg viewBox="0 0 40 44" fill="none">
              <rect x="14" y="6" width="12" height="4" rx="1.5" fill="currentColor" opacity="0.75" />
              <rect x="10" y="10" width="20" height="27" rx="7" fill="currentColor" opacity="0.16" stroke="currentColor" strokeWidth="1.5" />
              <circle cx="17" cy="20" r="2.2" fill="#fff0a8" />
              <circle cx="24" cy="26" r="2.6" fill="#facc15" />
              <circle cx="19" cy="30" r="1.5" fill="#fef08a" />
            </svg>
          )}
          {palette === 'aurora' && (
            <svg viewBox="0 0 40 44" fill="none">
              <polygon points="20,4 33,22 20,40 7,22" fill="currentColor" opacity="0.2" stroke="currentColor" strokeWidth="1.5" />
              <polygon points="20,10 27,22 20,34 13,22" fill="#b894ff" opacity="0.55" />
              <circle cx="20" cy="22" r="3" fill="#ffffff" />
            </svg>
          )}
          {palette === 'arina' && (
            <svg viewBox="0 0 40 44" fill="none">
              <path d="M20 4 L23 12 L32 12 L25 17 L27.5 25 L20 20 L12.5 25 L15 17 L8 12 L17 12 Z" fill="currentColor" opacity="0.92" />
              <rect x="18" y="24" width="4" height="16" rx="2" fill="#ffe0b5" opacity="0.9" />
            </svg>
          )}
          {palette === 'cinema' && (
            <svg viewBox="0 0 40 44" fill="none">
              <circle cx="20" cy="22" r="15" stroke="currentColor" strokeWidth="1.8" fill="currentColor" opacity="0.14" />
              <circle cx="20" cy="22" r="15" stroke="currentColor" strokeWidth="1.6" />
              <circle cx="20" cy="22" r="3.4" fill="currentColor" />
              <circle cx="20" cy="12" r="3" fill="currentColor" opacity="0.72" />
              <circle cx="28.6" cy="17" r="3" fill="currentColor" opacity="0.72" />
              <circle cx="28.6" cy="27" r="3" fill="currentColor" opacity="0.72" />
              <circle cx="20" cy="32" r="3" fill="currentColor" opacity="0.72" />
              <circle cx="11.4" cy="27" r="3" fill="currentColor" opacity="0.72" />
              <circle cx="11.4" cy="17" r="3" fill="currentColor" opacity="0.72" />
            </svg>
          )}
          {palette === 'twilight' && (
            <svg viewBox="0 0 40 44" fill="none">
              <path d="M25 10 C17 11, 13 18, 15 25 C17 31, 24 34, 30 31 C24 31, 20 26, 20 20 C20 15, 22 12, 25 10 Z" fill="currentColor" opacity="0.92" />
              <path d="M8 14 L29 22" stroke="#79c8ff" strokeWidth="1.6" strokeLinecap="round" opacity="0.85" />
              <path d="M11 19 L28 24" stroke="#ff9c7a" strokeWidth="1.4" strokeLinecap="round" opacity="0.85" />
              <circle cx="30" cy="23" r="2.6" fill="#ffffff" />
            </svg>
          )}
          {palette === 'ink' && (
            <svg viewBox="0 0 40 44" fill="none">
              <rect x="7" y="9" width="26" height="26" rx="4" fill="#b83227" opacity="0.9" />
              <rect x="9.5" y="11.5" width="21" height="21" rx="2.5" stroke="#f7f3ea" strokeWidth="1.2" opacity="0.85" />
              <text x="20" y="27.5" textAnchor="middle" fill="#f7f3ea" fontSize="15" fontWeight="700" fontFamily="serif">墨</text>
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
          className={`theme-ix-pill${palette === 'rain' && rainSoundOn ? ' is-on' : ''}`}
          onClick={handleThirdButton}
          title={meta.summonTitle}
        >
          {palette === 'rain' ? (rainSoundOn ? '🔊 听雨' : '🎧 听雨') : meta.summonLabel}
        </button>
      </div>
    </div>
  );
}
