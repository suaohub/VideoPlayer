import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './ChristmasInteractive.css';

export type ChristmasLightMode = 'twinkle' | 'hearth' | 'blizzard';

const LIGHT_MODES: { id: ChristmasLightMode; label: string; short: string }[] = [
  { id: 'twinkle', label: '缤纷彩灯', short: '彩灯' },
  { id: 'hearth', label: '壁炉暖金', short: '暖金' },
  { id: 'blizzard', label: '圣诞飞雪', short: '飞雪' },
];

const CHRISTMAS_WISHES = [
  '平安夜快乐！今晚选一部最爱的片子窝着看吧',
  '圣诞老人路过你的媒体库，塞了一袋好心情',
  '鲁道夫的红鼻子为你照亮今夜的私人影院',
  '愿你的片单永不剧荒，硬盘永远还有空间',
  '叮咚！雪花落下来了，祝你冬日温暖顺遂',
  '热红酒、好电影和下雪的夜晚最配啦',
  'Merry Christmas! 愿每一帧画面都有星光相伴',
];

function getChristmasGreeting(): { badge: string; title: string } {
  const now = new Date();
  const month = now.getMonth() + 1;
  const day = now.getDate();
  if (month === 12 && day === 24) {
    return { badge: '12·24 平安夜', title: '平安夜快乐' };
  }
  if (month === 12 && day === 25) {
    return { badge: '12·25 圣诞节', title: 'Merry Christmas' };
  }
  if (month === 12 && day < 24) {
    return { badge: `倒计时 ${25 - day} 天`, title: '圣诞将至' };
  }
  return { badge: '冬日限定', title: '圣诞夜语' };
}

interface BurstParticle {
  id: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  rot: number;
  scale: number;
  color: string;
  kind: 'star' | 'snow' | 'ribbon';
  delay: number;
}

interface ChristmasOverlayProps {
  lightMode: ChristmasLightMode;
  sleighRunId: number;
  burstRequest: { id: number; x?: number; y?: number } | null;
  onSleighClick: (x: number, y: number) => void;
}

/**
 * 全屏圣诞限定前景交互层：
 * 1. 顶栏边缘立体彩灯串（随 lightMode 切换 缤纷/暖金/飞雪）
 * 2. 定时或手动召唤的「圣诞老人 & 红鼻鲁道夫雪橇」掠过夜空（可点击触发礼花）
 * 3. 点击触发的 1.8s 轻量星尘雪花礼花（播完即销毁，零常驻开销）
 */
export function ChristmasOverlay({
  lightMode,
  sleighRunId,
  burstRequest,
  onSleighClick,
}: ChristmasOverlayProps) {
  const [sleighKey, setSleighKey] = useState(0);
  const [sleighVisible, setSleighVisible] = useState(false);
  const [particles, setParticles] = useState<BurstParticle[]>([]);
  const burstTimerRef = useRef<number | null>(null);
  const sleighHideRef = useRef<number | null>(null);

  const launchSleigh = useCallback(() => {
    setSleighKey((k) => k + 1);
    setSleighVisible(true);
    if (sleighHideRef.current != null) window.clearTimeout(sleighHideRef.current);
    sleighHideRef.current = window.setTimeout(() => {
      setSleighVisible(false);
      sleighHideRef.current = null;
    }, 11500);
  }, []);

  // 切换到圣诞主题 3.2 秒后先飞过一次惊喜，之后每 32 秒优雅掠过一次
  useEffect(() => {
    const first = window.setTimeout(launchSleigh, 3200);
    const interval = window.setInterval(launchSleigh, 34000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(interval);
      if (sleighHideRef.current != null) window.clearTimeout(sleighHideRef.current);
    };
  }, [launchSleigh]);

  // 手动召唤雪橇
  useEffect(() => {
    if (sleighRunId > 0) launchSleigh();
  }, [sleighRunId, launchSleigh]);

  // 触发一次轻量礼花爆发（1.8s 后清空 DOM）
  useEffect(() => {
    if (!burstRequest) return;
    const originX = burstRequest.x ?? window.innerWidth * 0.5;
    const originY = burstRequest.y ?? window.innerHeight * 0.42;
    const colors = ['#ffd97a', '#ff5e66', '#5ce0a8', '#ffffff', '#ff9b54', '#9be2ff'];
    const kinds: BurstParticle['kind'][] = ['star', 'snow', 'ribbon'];
    const batch: BurstParticle[] = Array.from({ length: 26 }, (_, i) => {
      const angle = (Math.PI * 2 * i) / 26 + (Math.random() - 0.5) * 0.35;
      const dist = 70 + Math.random() * 170;
      return {
        id: burstRequest.id * 100 + i,
        x: originX,
        y: originY,
        dx: Math.cos(angle) * dist,
        dy: Math.sin(angle) * dist - 36,
        rot: Math.round((Math.random() - 0.5) * 420),
        scale: 0.75 + Math.random() * 0.75,
        color: colors[i % colors.length],
        kind: kinds[i % kinds.length],
        delay: Math.round(Math.random() * 90),
      };
    });
    setParticles(batch);
    if (burstTimerRef.current != null) window.clearTimeout(burstTimerRef.current);
    burstTimerRef.current = window.setTimeout(() => {
      setParticles([]);
      burstTimerRef.current = null;
    }, 1850);
  }, [burstRequest]);

  useEffect(() => () => {
    if (burstTimerRef.current != null) window.clearTimeout(burstTimerRef.current);
  }, []);

  const bulbs = useMemo(() => {
    const palette = lightMode === 'hearth'
      ? ['gold', 'amber', 'gold', 'warm']
      : lightMode === 'blizzard'
        ? ['ice', 'gold', 'ice', 'white']
        : ['red', 'gold', 'green', 'ice'];
    return Array.from({ length: 16 }, (_, idx) => {
      const x = 36 + idx * 75;
      // 模拟挂线自然下垂弧度（每 4 颗一小段弧）
      const phase = (idx % 4) / 3;
      const sag = Math.sin(phase * Math.PI) * 14;
      return {
        idx,
        x,
        y: 8 + sag,
        tone: palette[idx % palette.length],
      };
    });
  }, [lightMode]);

  return (
    <div className={`xmas-overlay is-mode-${lightMode}`} aria-hidden="true">
      {/* 顶栏立体彩灯串 */}
      <svg className="xmas-string-lights" viewBox="0 0 1200 38" preserveAspectRatio="none">
        <path
          className="xmas-wire"
          d="M0 4 Q150 26 300 6 Q450 26 600 6 Q750 26 900 6 Q1050 26 1200 4"
          fill="none"
        />
        {bulbs.map((bulb) => (
          <g key={bulb.idx} className={`xmas-bulb-group is-${bulb.tone}`} style={{ animationDelay: `${-(bulb.idx * 0.37).toFixed(2)}s` }}>
            <rect x={bulb.x - 2.2} y={bulb.y - 3} width="4.4" height="4.2" rx="1" className="xmas-bulb-cap" />
            <ellipse cx={bulb.x} cy={bulb.y + 5.2} rx="4.2" ry="6" className="xmas-bulb-glass" />
            <circle cx={bulb.x - 1.2} cy={bulb.y + 3.2} r="1.2" className="xmas-bulb-glint" />
          </g>
        ))}
      </svg>

      {/* 飞跃夜空的圣诞老人与红鼻鲁道夫驯鹿雪橇 */}
      {sleighVisible && (
        <button
          key={sleighKey}
          type="button"
          className="xmas-sleigh-flyer"
          title="点我领取圣诞祝福！"
          aria-label="圣诞老人雪橇彩蛋"
          onClick={(event) => {
            event.stopPropagation();
            onSleighClick(event.clientX, event.clientY);
          }}
        >
          <span className="xmas-sleigh-trail" />
          <svg className="xmas-sleigh-svg" viewBox="0 0 210 66" fill="none">
            {/* 缰绳 */}
            <path d="M88 30 C110 24, 132 28, 168 25" stroke="currentColor" strokeWidth="1.2" opacity="0.55" />
            {/* 礼物袋与雪橇 */}
            <path d="M18 46 C26 52, 66 52, 82 44 C88 40, 91 34, 86 30" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
            <path d="M26 48 L24 40 L74 40 L78 28 L58 28 L52 35 L32 35 Z" fill="currentColor" opacity="0.92" />
            {/* 礼物堆 */}
            <circle cx="38" cy="28" r="8" fill="#e85d63" opacity="0.92" />
            <rect x="44" y="23" width="9" height="9" rx="1.5" fill="#ffd97a" />
            {/* 圣诞老人剪影与红帽 */}
            <circle cx="64" cy="23" r="5" fill="#ffe6c7" />
            <path d="M58 20 C61 11, 70 11, 74 18 Z" fill="#e85d63" />
            <circle cx="75" cy="18" r="2.2" fill="#ffffff" />
            <path d="M58 29 C60 25, 68 25, 71 34 L56 34 Z" fill="#e85d63" />
            {/* 第二只驯鹿 */}
            <g transform="translate(106, 16)" fill="currentColor" opacity="0.82">
              <ellipse cx="14" cy="16" rx="10" ry="5.5" />
              <path d="M21 14 L26 6 L29 7 L25 16 Z" />
              <circle cx="28" cy="6" r="3.2" />
              <path d="M26 3 L24 -3 M26 0 L29 -2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
              <path d="M7 20 L3 29 M12 20 L14 29 M19 20 L23 28" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </g>
            {/* 领头红鼻鲁道夫 */}
            <g transform="translate(154, 12)" fill="currentColor" opacity="0.95">
              <ellipse cx="15" cy="17" rx="11" ry="6" />
              <path d="M23 15 L29 6 L32 8 L27 17 Z" />
              <circle cx="31" cy="7" r="3.5" />
              <path d="M29 3 L26 -4 M29 0 L33 -3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
              <path d="M7 21 L2 31 M13 21 L16 31 M21 21 L26 30" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
              {/* 发光红鼻子 */}
              <circle className="xmas-rudolph-nose" cx="35.5" cy="7.5" r="2.6" fill="#ff3b47" />
            </g>
          </svg>
        </button>
      )}

      {/* 圣诞星尘雪花礼花 */}
      {particles.length > 0 && (
        <div className="xmas-burst-layer">
          {particles.map((p) => (
            <span
              key={p.id}
              className={`xmas-burst-particle is-${p.kind}`}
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
              {p.kind === 'snow' ? '❄' : p.kind === 'star' ? '✦' : '▬'}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

interface ChristmasSidebarCardProps {
  lightMode: ChristmasLightMode;
  onCycleLightMode: () => void;
  onTriggerBurst: (x: number, y: number, wish: string) => void;
  onSummonSleigh: () => void;
}

/**
 * 侧边栏圣诞限定互动小卡片（仅圣诞主题显示）：
 * - 点击迷你圣诞树：摇晃掉雪 + 全屏礼花 + 随机圣诞签文
 * - 一键切换 3 种彩灯模式（彩灯 / 暖金 / 飞雪）
 * - 一键召唤圣诞老人雪橇飞过夜空
 */
export function ChristmasSidebarCard({
  lightMode,
  onCycleLightMode,
  onTriggerBurst,
  onSummonSleigh,
}: ChristmasSidebarCardProps) {
  const [shaking, setShaking] = useState(false);
  const [wishIndex, setWishIndex] = useState(0);
  const shakeTimerRef = useRef<number | null>(null);
  const greeting = useMemo(() => getChristmasGreeting(), []);
  const currentModeInfo = LIGHT_MODES.find((m) => m.id === lightMode) ?? LIGHT_MODES[0];

  useEffect(() => () => {
    if (shakeTimerRef.current != null) window.clearTimeout(shakeTimerRef.current);
  }, []);

  const handleShakeTree = (event: React.MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const nextIdx = (wishIndex + 1) % CHRISTMAS_WISHES.length;
    setWishIndex(nextIdx);
    setShaking(false);
    window.requestAnimationFrame(() => setShaking(true));
    if (shakeTimerRef.current != null) window.clearTimeout(shakeTimerRef.current);
    shakeTimerRef.current = window.setTimeout(() => setShaking(false), 620);
    onTriggerBurst(rect.left + rect.width / 2, rect.top + rect.height / 2, CHRISTMAS_WISHES[nextIdx]);
  };

  return (
    <div className="xmas-sidebar-card" role="region" aria-label="圣诞限定互动挂件">
      <div className="xmas-sidebar-top">
        <button
          type="button"
          className={`xmas-mini-tree-btn${shaking ? ' is-shaking' : ''}`}
          onClick={handleShakeTree}
          title="点我摇晃圣诞树 · 放礼花抽圣诞祝福"
          aria-label="摇晃迷你圣诞树"
        >
          <svg viewBox="0 0 44 48" fill="none">
            <path className="xmas-card-star" d="M22 2 L24.2 8.2 L30.8 8.4 L25.6 12.2 L27.4 18.4 L22 14.8 L16.6 18.4 L18.4 12.2 L13.2 8.4 L19.8 8.2 Z" />
            <path d="M22 12 L33 25 L27.5 25 L36 35 L29 35 L38 43 L6 43 L15 35 L8 35 L16.5 25 L11 25 Z" fill="currentColor" />
            <rect x="19" y="43" width="6" height="4.5" rx="1" fill="#8b5a3c" />
            <circle cx="18" cy="24" r="1.9" fill="#ff5e66" />
            <circle cx="25" cy="27" r="1.7" fill="#ffd97a" />
            <circle cx="15" cy="34" r="2" fill="#ffd97a" />
            <circle cx="23" cy="36" r="2.1" fill="#ff5e66" />
            <circle cx="29" cy="39" r="1.9" fill="#7cf0c2" />
          </svg>
        </button>
        <div className="xmas-sidebar-copy">
          <span className="xmas-sidebar-badge">{greeting.badge}</span>
          <strong>{greeting.title}</strong>
        </div>
      </div>

      <div className="xmas-sidebar-controls">
        <button
          type="button"
          className="xmas-ctrl-pill"
          onClick={handleShakeTree}
          title="放一阵圣诞礼花并抽取祝福"
        >
          🎁 礼花
        </button>
        <button
          type="button"
          className="xmas-ctrl-pill"
          onClick={onCycleLightMode}
          title={`当前：${currentModeInfo.label}，点击切换圣诞灯效`}
        >
          ✨ {currentModeInfo.short}
        </button>
        <button
          type="button"
          className="xmas-ctrl-pill"
          onClick={onSummonSleigh}
          title="召唤圣诞老人与鲁道夫飞过夜空"
        >
          🦌 雪橇
        </button>
      </div>
    </div>
  );
}
