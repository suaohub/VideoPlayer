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

/** Reveal only after the first React render has committed its loaded data. */
export function revealApplication() {
  const root = document.getElementById('root');
  if (!root) return;
  const splash = document.getElementById('boot-splash');
  if (!splash) {
    root.classList.add('app-ready');
    root.removeAttribute('aria-hidden');
    root.removeAttribute('inert');
    return;
  }
  if (splash.classList.contains('is-exiting')) return;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const duration = reducedMotion ? 160 : 680;
  const source = splash.querySelector<HTMLImageElement>('.splash-mark img');
  const target = root.querySelector<HTMLImageElement>('.brand-mark img');
  // 先读几何信息再批量写 DOM class，避免 Write -> Read 强制同步回流
  const sourceRect = source?.getBoundingClientRect();
  const targetRect = target?.getBoundingClientRect();
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;

  root.classList.add('app-ready');
  root.removeAttribute('aria-hidden');
  root.style.setProperty('--boot-handoff-duration', `${duration}ms`);

  const animations: Animation[] = [];
  let flyingMark: HTMLImageElement | null = null;
  let effects: HTMLDivElement | null = null;
  let cleaned = false;

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    window.clearTimeout(fallback);
    window.removeEventListener('resize', cleanup);
    flyingMark?.remove();
    effects?.remove();
    splash.remove();
    root.classList.remove('app-entering', 'has-boot-logo-flight');
    root.style.removeProperty('--boot-handoff-duration');
    root.removeAttribute('inert');
    document.documentElement.dataset.bootState = 'complete';
    animations.forEach(animation => animation.cancel());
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

    if (!reducedMotion && source && sourceRect && targetRect && sourceRect.width > 0 && targetRect.width > 0) {
      flyingMark = source.cloneNode(false) as HTMLImageElement;
      flyingMark.removeAttribute('id');
      flyingMark.className = 'boot-flying-mark';
      flyingMark.alt = '';
      flyingMark.setAttribute('aria-hidden', 'true');
      Object.assign(flyingMark.style, {
        left: `${sourceRect.left}px`,
        top: `${sourceRect.top}px`,
        width: `${sourceRect.width}px`,
        height: `${sourceRect.height}px`,
      });
      document.body.appendChild(flyingMark);
      splash.classList.add('has-logo-flight');
      root.classList.add('has-boot-logo-flight');

      const endX = targetRect.left + targetRect.width / 2;
      const endY = targetRect.top + targetRect.height / 2;
      const dx = endX - originX;
      const dy = endY - originY;
      const scaleX = targetRect.width / sourceRect.width;
      const scaleY = targetRect.height / sourceRect.height;

      animations.push(flyingMark.animate([
        { transform: 'translate3d(0px, 0px, 0) scale(1, 1)', opacity: 1 },
        {
          offset: 0.85,
          transform: `translate3d(${dx}px, ${dy}px, 0) scale(${scaleX * 1.05}, ${scaleY * 1.05})`,
          opacity: 1,
        },
        {
          transform: `translate3d(${dx}px, ${dy}px, 0) scale(${scaleX}, ${scaleY})`,
          opacity: 1,
        },
      ], {
        duration: Math.round(duration * 0.86),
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
}
