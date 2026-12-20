type BootStage = 'preferences' | 'library' | 'ready';

const BOOT_MESSAGES: Record<BootStage, string> = {
  preferences: '正在读取你的偏好设置',
  library: '正在载入目录与媒体记录',
  ready: '一切就绪，欢迎回来',
};

export function setBootStage(stage: BootStage, message = BOOT_MESSAGES[stage]) {
  const splash = document.getElementById('boot-splash');
  if (!splash) return;
  splash.dataset.stage = stage;
  const status = splash.querySelector('.splash-status-text');
  if (status) status.textContent = message;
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
  const duration = reducedMotion ? 160 : 680;
  const source = splash.querySelector<HTMLImageElement>('.splash-mark img');
  // 先读几何信息再批量写 DOM class，避免 Write -> Read 强制同步回流
  const sourceRect = source?.getBoundingClientRect();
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
      const radius = Math.hypot(Math.max(originX, viewportWidth - originX), Math.max(originY, viewportHeight - originY)) + 24;
      effects = document.createElement('div');
      effects.className = 'boot-handoff-effects';
      effects.setAttribute('aria-hidden', 'true');
      document.body.appendChild(effects);

      animations.push(root.animate([
        { clipPath: `circle(0px at ${originX}px ${originY}px)`, transform: 'translate3d(0, 0, 0) scale(0.988)', opacity: 0.82 },
        { clipPath: `circle(${radius}px at ${originX}px ${originY}px)`, transform: 'translate3d(0, 0, 0) scale(1)', opacity: 1 },
      ], {
        duration,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'both',
      }));
    }

    animations.push(splash.animate(
      reducedMotion
        ? [{ opacity: 1 }, { opacity: 0 }]
        : [
            { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
            { offset: 0.72, opacity: 0.22, transform: 'translate3d(0, 0, 0) scale(1.025)' },
            { opacity: 0, transform: 'translate3d(0, 0, 0) scale(1.035)' },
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
