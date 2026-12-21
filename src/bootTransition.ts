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

/** Reveal the application and resolve after its entrance transition is cleaned up. */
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
  const duration = reducedMotion ? 160 : 720;
  const source = splash.querySelector<HTMLImageElement>('.splash-mark img');
  const stage = splash.querySelector<HTMLElement>('.splash-stage');
  const frame = splash.querySelector<HTMLElement>('.splash-frame');
  // 先读几何信息与样式变量，再批量写 DOM class，避免 Write -> Read 强制同步回流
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
    root.classList.remove('app-entering', 'has-boot-logo-flight');
    root.style.removeProperty('--boot-handoff-duration');
    root.removeAttribute('inert');
    document.documentElement.dataset.bootState = 'complete';
    animations.forEach(animation => animation.cancel());
    resolveTransition();
  };

  const fallback = window.setTimeout(cleanup, duration + 200);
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
      const radius = Math.hypot(Math.max(originX, viewportWidth - originX), Math.max(originY, viewportHeight - originY)) + 28;
      effects = document.createElement('div');
      effects.className = 'boot-handoff-effects';
      effects.setAttribute('aria-hidden', 'true');

      // 双层差速光学波纹：主光环与主界面光圈同步展开，外环轻微领跑增强空间景深
      const baseSize = 128;
      const irisRing = document.createElement('div');
      irisRing.className = 'boot-iris-ring';
      if (accent) irisRing.style.setProperty('--splash-accent', accent);
      if (accent2) irisRing.style.setProperty('--splash-accent-2', accent2);
      irisRing.style.left = `${originX - baseSize / 2}px`;
      irisRing.style.top = `${originY - baseSize / 2}px`;
      irisRing.style.width = `${baseSize}px`;
      irisRing.style.height = `${baseSize}px`;
      effects.appendChild(irisRing);

      const outerRing = document.createElement('div');
      outerRing.className = 'boot-iris-ring-outer';
      if (accent) outerRing.style.setProperty('--splash-accent', accent);
      outerRing.style.left = `${originX - baseSize / 2}px`;
      outerRing.style.top = `${originY - baseSize / 2}px`;
      outerRing.style.width = `${baseSize}px`;
      outerRing.style.height = `${baseSize}px`;
      effects.appendChild(outerRing);
      document.body.appendChild(effects);

      const ringScale = (radius * 2) / baseSize;
      animations.push(irisRing.animate([
        { transform: 'translate3d(0, 0, 0) scale(0.78)', opacity: 0.88 },
        { offset: 0.45, opacity: 0.48 },
        { transform: `translate3d(0, 0, 0) scale(${ringScale.toFixed(3)})`, opacity: 0 },
      ], {
        duration,
        easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
        fill: 'both',
      }));

      animations.push(outerRing.animate([
        { transform: 'translate3d(0, 0, 0) scale(0.95)', opacity: 0.55 },
        { offset: 0.38, opacity: 0.28 },
        { transform: `translate3d(0, 0, 0) scale(${(ringScale * 1.18).toFixed(3)})`, opacity: 0 },
      ], {
        duration: Math.round(duration * 0.88),
        easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
        fill: 'both',
      }));

      animations.push(root.animate([
        { clipPath: `circle(0px at ${originX}px ${originY}px)`, transform: 'translate3d(0, 0, 0) scale(0.986)', opacity: 0.86 },
        { clipPath: `circle(${radius}px at ${originX}px ${originY}px)`, transform: 'translate3d(0, 0, 0) scale(1)', opacity: 1 },
      ], {
        duration,
        easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
        fill: 'both',
      }));

      if (stage) {
        animations.push(stage.animate([
          { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 1 },
          { transform: 'translate3d(0, -10px, 0) scale(1.022)', opacity: 0 },
        ], {
          duration: Math.round(duration * 0.58),
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'both',
        }));
      }

      if (frame) {
        animations.push(frame.animate([
          { transform: 'translate3d(0, 0, 0)', opacity: 1 },
          { transform: 'translate3d(0, -4px, 0)', opacity: 0 },
        ], {
          duration: Math.round(duration * 0.45),
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'both',
        }));
      }
    }

    animations.push(splash.animate(
      reducedMotion
        ? [{ opacity: 1 }, { opacity: 0 }]
        : [
            { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
            { offset: 0.65, opacity: 0.18, transform: 'translate3d(0, 0, 0) scale(1.035)' },
            { opacity: 0, transform: 'translate3d(0, 0, 0) scale(1.05)' },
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
