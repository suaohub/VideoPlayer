type BootStage = 'preferences' | 'library' | 'ready';

const BOOT_MESSAGES: Record<BootStage, string> = {
  preferences: '正在读取你的偏好设置',
  library: '正在载入目录与媒体记录',
  ready: '一切就绪，欢迎回来',
};

const BOOT_STAGE_CODES: Record<BootStage, string> = {
  preferences: '01 / 03',
  library: '02 / 03',
  ready: '03 / 03',
};

export function setBootStage(stage: BootStage, message = BOOT_MESSAGES[stage]) {
  const splash = document.getElementById('boot-splash');
  if (!splash) return;
  splash.dataset.stage = stage;
  const status = splash.querySelector('.splash-status-text');
  if (status) status.textContent = message;
  const code = splash.querySelector('.splash-stage-code');
  if (code) code.textContent = BOOT_STAGE_CODES[stage];
}

/** Reveal the application through a cinema iris portal and resolve after cleanup. */
export function revealApplication(): Promise<void> {
  const root = document.getElementById('root');
  if (!root) return Promise.resolve();
  const splash = document.getElementById('boot-splash');
  if (!splash) {
    root.classList.add('app-ready');
    root.removeAttribute('aria-hidden');
    root.removeAttribute('inert');
    return Promise.resolve();
  }
  if (splash.classList.contains('is-exiting')) return Promise.resolve();

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const duration = reducedMotion ? 160 : 760;

  // 批量读取几何与样式变量，再写 DOM，避免 Write -> Read 强制同步回流
  const source = splash.querySelector<HTMLImageElement>('.splash-mark img');
  const stage = splash.querySelector<HTMLElement>('.splash-stage');
  const irisBlades = splash.querySelector<SVGElement>('.splash-iris-blades');
  const lensDial = splash.querySelector<SVGElement>('.splash-lens-dial');
  const flareBeam = splash.querySelector<HTMLElement>('.splash-flare-beam');
  const flareCore = splash.querySelector<HTMLElement>('.splash-flare-core');
  const mark = splash.querySelector<HTMLElement>('.splash-mark');
  const curtainTop = splash.querySelector<HTMLElement>('.splash-curtain-top');
  const curtainBottom = splash.querySelector<HTMLElement>('.splash-curtain-bottom');
  const corners = Array.from(splash.querySelectorAll<HTMLElement>('.splash-corner'));

  const sourceRect = source?.getBoundingClientRect();
  const splashStyle = window.getComputedStyle(splash);
  const accent = splashStyle.getPropertyValue('--splash-accent').trim();
  const accent2 = splashStyle.getPropertyValue('--splash-accent-2').trim();
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;

  root.classList.add('app-ready');
  root.removeAttribute('aria-hidden');
  root.style.setProperty('--boot-handoff-duration', `${duration}ms`);

  const animations: Animation[] = [];
  let effects: HTMLDivElement | null = null;
  let cleaned = false;
  let resolveTransition!: () => void;
  const transitionFinished = new Promise<void>((resolve) => {
    resolveTransition = resolve;
  });

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    window.clearTimeout(fallback);
    window.removeEventListener('resize', cleanup);
    effects?.remove();
    splash.remove();
    root.classList.remove('app-entering', 'is-iris-reveal', 'has-boot-logo-flight');
    root.style.removeProperty('--boot-handoff-duration');
    root.style.removeProperty('transform-origin');
    root.removeAttribute('inert');
    document.documentElement.dataset.bootState = 'complete';
    animations.forEach(animation => animation.cancel());
    resolveTransition();
  };

  const fallback = window.setTimeout(cleanup, duration + 220);
  window.addEventListener('resize', cleanup, { once: true });
  root.setAttribute('inert', '');
  root.classList.add('app-entering');
  document.documentElement.dataset.bootState = 'entering';
  splash.setAttribute('aria-hidden', 'true');
  splash.classList.add('is-exiting');

  try {
    const originX = sourceRect ? sourceRect.left + sourceRect.width / 2 : viewportWidth / 2;
    const originY = sourceRect ? sourceRect.top + sourceRect.height / 2 : viewportHeight / 2;

    if (!reducedMotion) {
      const radius = Math.hypot(
        Math.max(originX, viewportWidth - originX),
        Math.max(originY, viewportHeight - originY),
      ) + 32;

      // 将主界面置于光圈之上，通过精确对齐光学中心的 clip-path 从镜头内部直接绽放
      root.classList.add('is-iris-reveal');
      splash.classList.add('is-iris-reveal');
      root.style.transformOrigin = `${originX}px ${originY}px`;

      const effectsLayer = document.createElement('div');
      effectsLayer.className = 'boot-handoff-effects';
      effectsLayer.setAttribute('aria-hidden', 'true');
      effects = effectsLayer;

      // 使用 420px 基准环减少放大倍率，避免边线在高速扩张时变粗模糊
      const baseSize = 420;
      const createRing = (className: string) => {
        const ring = document.createElement('div');
        ring.className = className;
        if (accent) ring.style.setProperty('--splash-accent', accent);
        if (accent2) ring.style.setProperty('--splash-accent-2', accent2);
        ring.style.left = `${originX - baseSize / 2}px`;
        ring.style.top = `${originY - baseSize / 2}px`;
        ring.style.width = `${baseSize}px`;
        ring.style.height = `${baseSize}px`;
        effectsLayer.appendChild(ring);
        return ring;
      };

      const irisRing = createRing('boot-iris-ring');
      const outerRing = createRing('boot-iris-ring-outer');
      const innerRing = createRing('boot-iris-ring-inner');
      document.body.appendChild(effectsLayer);

      const ringScale = (radius * 2) / baseSize;
      const irisEase = 'cubic-bezier(0.16, 1, 0.3, 1)';

      // 主光环与 clip-path 边界严格同速同缓动，紧贴虹膜开口边缘
      animations.push(irisRing.animate([
        { transform: 'translate3d(0, 0, 0) scale(0.05)', opacity: 0.94 },
        { offset: 0.42, opacity: 0.56 },
        { transform: `translate3d(0, 0, 0) scale(${ringScale.toFixed(3)})`, opacity: 0 },
      ], {
        duration,
        easing: irisEase,
        fill: 'both',
      }));

      // 外环轻微领跑形成空间折射景深
      animations.push(outerRing.animate([
        { transform: 'translate3d(0, 0, 0) scale(0.26)', opacity: 0.62 },
        { offset: 0.36, opacity: 0.28 },
        { transform: `translate3d(0, 0, 0) scale(${(ringScale * 1.18).toFixed(3)})`, opacity: 0 },
      ], {
        duration: Math.round(duration * 0.86),
        easing: irisEase,
        fill: 'both',
      }));

      // 内环柔和尾随，照亮刚刚显露的主界面
      animations.push(innerRing.animate([
        { transform: 'translate3d(0, 0, 0) scale(0.02)', opacity: 0.72 },
        { offset: 0.5, opacity: 0.26 },
        { transform: `translate3d(0, 0, 0) scale(${(ringScale * 0.88).toFixed(3)})`, opacity: 0 },
      ], {
        duration: Math.round(duration * 0.96),
        easing: irisEase,
        fill: 'both',
      }));

      // 主界面从徽标中心如穿过电影镜头般绽放展开
      animations.push(root.animate([
        { clipPath: `circle(0px at ${originX}px ${originY}px)`, transform: 'translate3d(0, 0, 0) scale(0.976)', opacity: 0.92 },
        { offset: 0.16, opacity: 1 },
        { clipPath: `circle(${radius}px at ${originX}px ${originY}px)`, transform: 'translate3d(0, 0, 0) scale(1)', opacity: 1 },
      ], {
        duration,
        easing: irisEase,
        fill: 'both',
      }));

      // 镜头外部机械结构同步向外旋开、拉近穿越（因为持续旋转在内层 rotor 上，这里零跳帧）
      if (irisBlades) {
        animations.push(irisBlades.animate([
          { transform: 'scale(1) rotate(0deg)', opacity: 0.94 },
          { transform: 'scale(1.68) rotate(54deg)', opacity: 0 },
        ], {
          duration: Math.round(duration * 0.64),
          easing: irisEase,
          fill: 'both',
        }));
      }

      if (lensDial) {
        animations.push(lensDial.animate([
          { transform: 'scale(1) rotate(0deg)', opacity: 1 },
          { transform: 'scale(1.42) rotate(-24deg)', opacity: 0 },
        ], {
          duration: Math.round(duration * 0.68),
          easing: irisEase,
          fill: 'both',
        }));
      }

      if (flareBeam) {
        animations.push(flareBeam.animate([
          { transform: 'translate3d(-50%, -50%, 0) scaleX(1) scaleY(1)', opacity: 0.72 },
          { transform: 'translate3d(-50%, -50%, 0) scaleX(1.55) scaleY(2.2)', opacity: 0 },
        ], {
          duration: Math.round(duration * 0.56),
          easing: irisEase,
          fill: 'both',
        }));
      }

      if (flareCore) {
        animations.push(flareCore.animate([
          { transform: 'translate3d(-50%, -50%, 0) scale(1)', opacity: 0.65 },
          { transform: 'translate3d(-50%, -50%, 0) scale(1.75)', opacity: 0 },
        ], {
          duration: Math.round(duration * 0.54),
          easing: irisEase,
          fill: 'both',
        }));
      }

      if (mark) {
        animations.push(mark.animate([
          { transform: 'scale(1)', opacity: 1 },
          { transform: 'scale(1.2)', opacity: 0 },
        ], {
          duration: Math.round(duration * 0.42),
          easing: irisEase,
          fill: 'both',
        }));
      }

      // 上下 2.39:1 影院幕布向两侧退场
      if (curtainTop) {
        animations.push(curtainTop.animate([
          { transform: 'translate3d(0, 0, 0)', opacity: 1 },
          { transform: 'translate3d(0, -100%, 0)', opacity: 0 },
        ], {
          duration: Math.round(duration * 0.62),
          easing: irisEase,
          fill: 'both',
        }));
      }

      if (curtainBottom) {
        animations.push(curtainBottom.animate([
          { transform: 'translate3d(0, 0, 0)', opacity: 1 },
          { transform: 'translate3d(0, 100%, 0)', opacity: 0 },
        ], {
          duration: Math.round(duration * 0.62),
          easing: irisEase,
          fill: 'both',
        }));
      }

      for (const corner of corners) {
        animations.push(corner.animate([
          { opacity: 0.72 },
          { opacity: 0 },
        ], {
          duration: Math.round(duration * 0.36),
          easing: 'ease-out',
          fill: 'both',
        }));
      }

      if (stage) {
        animations.push(stage.animate([
          { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 1 },
          { transform: 'translate3d(0, -6px, 0) scale(1.06)', opacity: 0 },
        ], {
          duration: Math.round(duration * 0.62),
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'both',
        }));
      }
    }

    animations.push(splash.animate(
      reducedMotion
        ? [{ opacity: 1 }, { opacity: 0 }]
        : [
            { opacity: 1 },
            { offset: 0.78, opacity: 0.92 },
            { opacity: 0 },
          ],
      {
        duration,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'both',
      },
    ));

    void Promise.allSettled(animations.map(animation => animation.finished)).then(cleanup);
  } catch {
    cleanup();
  }

  return transitionFinished;
}
