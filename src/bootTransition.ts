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
  if (splash?.classList.contains('is-exiting')) return;

  root.classList.add('app-ready');
  root.removeAttribute('aria-hidden');
  if (!splash) {
    root.removeAttribute('inert');
    return;
  }

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const duration = reducedMotion ? 160 : 1120;
  root.style.setProperty('--boot-handoff-duration', `${duration}ms`);
  const source = splash.querySelector<HTMLImageElement>('.splash-mark img');
  const target = root.querySelector<HTMLImageElement>('.brand-mark img');
  // Read the destination before its toolbar entrance animation applies a transform.
  const sourceRect = source?.getBoundingClientRect();
  const targetRect = target?.getBoundingClientRect();
  // Freeze the floating cards at their current position before stopping their CSS animations.
  const cards = Array.from(splash.querySelectorAll<HTMLElement>('.splash-tile')).map(element => ({
    element, rect: element.getBoundingClientRect(), transform: getComputedStyle(element).transform,
    opacity: getComputedStyle(element).opacity,
  }));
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
  // Also finish if a minimized window pauses a browser animation or a renderer drops a frame.
  const fallback = window.setTimeout(cleanup, duration + 200);
  // A maximize/resize changes the measured logo destination and reveal radius.
  window.addEventListener('resize', cleanup, { once: true });
  root.setAttribute('inert', '');
  root.classList.add('app-entering');
  document.documentElement.dataset.bootState = 'entering';
  splash.setAttribute('aria-hidden', 'true');
  splash.classList.add('is-exiting');

  try {
    const originX = sourceRect ? sourceRect.left + sourceRect.width / 2 : innerWidth / 2;
    const originY = sourceRect ? sourceRect.top + sourceRect.height / 2 : innerHeight / 2;
    if (!reducedMotion) {
      const radius = Math.hypot(Math.max(originX, innerWidth - originX), Math.max(originY, innerHeight - originY)) + 24;
      effects = document.createElement('div');
      effects.className = 'boot-handoff-effects';
      effects.setAttribute('aria-hidden', 'true');
      document.body.appendChild(effects);

      // The light wave and circular reveal share a timeline and origin, so the scene opens
      // into the application instead of simply dissolving into a fully formed window.
      const revealSteps = [
        { offset: 0, progress: 0, opacity: 0 },
        { offset: .14, progress: .035, opacity: .6 },
        { offset: .38, progress: .36, opacity: .65 },
        { offset: .66, progress: .85, opacity: .28 },
        { offset: .84, progress: 1, opacity: 0 },
        { offset: 1, progress: 1, opacity: 0 },
      ];
      animations.push(root.animate(revealSteps.map(({ offset, progress }) => ({
        offset, clipPath: `circle(${radius * progress}px at ${originX}px ${originY}px)`,
      })), { duration, easing: 'linear', fill: 'both' }));
      const wave = document.createElement('div');
      wave.className = 'boot-reveal-wave';
      Object.assign(wave.style, {
        left: `${originX - radius}px`, top: `${originY - radius}px`,
        width: `${radius * 2}px`, height: `${radius * 2}px`,
      });
      effects.appendChild(wave);
      animations.push(wave.animate(revealSteps.map(({ offset, progress, opacity }) => ({
        offset, transform: `scale(${Math.max(.001, progress)})`, opacity,
      })), { duration, easing: 'linear', fill: 'both' }));

      cards.forEach(({ element, rect, transform, opacity }, index) => {
        animations.push(element.animate([
          { transform, opacity },
          { transform: `translate(${originX - rect.left - rect.width / 2}px, ${originY - rect.top - rect.height / 2}px) rotate(0deg) scale(.12)`, opacity: 0 },
        ], { duration: 400, delay: index * 22, easing: 'cubic-bezier(.55, 0, .3, 1)', fill: 'both' }));
      });

      // Use temporary WAAPI effects above the existing page animations; canceling them
      // restores the settled page without restarting its normal entrance animation.
      root.querySelectorAll<HTMLElement>('.overview-enter-title, .overview-enter-feature, .overview-enter-rail, .overview-enter-stats, .overview-section').forEach((element, index) => {
        animations.push(element.animate([
          { opacity: 0, transform: 'translateY(28px)' },
          { opacity: 1, transform: 'translateY(0)' },
        ], { duration: 560, delay: 240 + Math.min(index, 5) * 58, easing: 'cubic-bezier(.16, 1, .3, 1)', fill: 'both' }));
      });
    }
    if (!reducedMotion && source && sourceRect && targetRect && sourceRect.width > 0 && targetRect.width > 0) {
      flyingMark = source.cloneNode(false) as HTMLImageElement;
      flyingMark.removeAttribute('id');
      flyingMark.className = 'boot-flying-mark';
      flyingMark.alt = '';
      flyingMark.setAttribute('aria-hidden', 'true');
      Object.assign(flyingMark.style, {
        left: `${sourceRect.left}px`, top: `${sourceRect.top}px`,
        width: `${sourceRect.width}px`, height: `${sourceRect.height}px`,
      });
      document.body.appendChild(flyingMark);
      splash.classList.add('has-logo-flight');
      root.classList.add('has-boot-logo-flight');
      const endX = targetRect.left + targetRect.width / 2;
      const endY = targetRect.top + targetRect.height / 2;
      const scaleX = targetRect.width / sourceRect.width;
      const scaleY = targetRect.height / sourceRect.height;
      const controlX = originX + Math.min(36, innerWidth * .03);
      const controlY = Math.max(sourceRect.height / 2, originY - 140);
      const approachX = endX + Math.min(170, (originX - endX) * .5);
      const approachY = Math.max(endY, 28);
      const pose = (x: number, y: number, sx: number, sy = sx, rotation = 0) =>
        `translate(${x - originX}px, ${y - originY}px) rotate(${rotation}deg) scale(${sx}, ${sy})`;
      const flight: Keyframe[] = [
        { offset: 0, transform: pose(originX, originY, 1) },
        { offset: .14, transform: pose(originX, originY - 4, 1.055, 1.055, 3) },
      ];
      const trailFrames: Keyframe[] = [{ offset: 0, strokeDashoffset: '.18', opacity: 0 }];
      for (let step = 0; step <= 24; step++) {
        const time = step / 24;
        const t = time * time * (3 - 2 * time);
        const rest = 1 - t;
        const x = rest ** 3 * originX + 3 * rest ** 2 * t * controlX + 3 * rest * t ** 2 * approachX + t ** 3 * endX;
        const y = rest ** 3 * (originY - 4) + 3 * rest ** 2 * t * controlY + 3 * rest * t ** 2 * approachY + t ** 3 * endY;
        const offset = .14 + time * .72;
        flight.push({ offset, transform: pose(x, y, 1.055 + (scaleX - 1.055) * t, 1.055 + (scaleY - 1.055) * t, 3 * rest) });
        trailFrames.push({ offset, strokeDashoffset: String(.18 - t), opacity: Math.sin(Math.PI * time) * .8 });
      }
      flight.push(
        { offset: .93, transform: pose(endX, endY, scaleX * 1.1, scaleY * 1.1) },
        { offset: 1, transform: pose(endX, endY, scaleX, scaleY) },
      );
      trailFrames.push({ offset: 1, strokeDashoffset: '-1', opacity: 0 });
      animations.push(flyingMark.animate(flight, { duration, easing: 'linear', fill: 'both' }));

      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.classList.add('boot-flight-path');
      svg.setAttribute('viewBox', `0 0 ${innerWidth} ${innerHeight}`);
      for (const className of ['boot-flight-glow', 'boot-flight-thread']) {
        const path = document.createElementNS(svg.namespaceURI, 'path');
        path.setAttribute('class', className);
        path.setAttribute('d', `M ${originX} ${originY - 4} C ${controlX} ${controlY}, ${approachX} ${approachY}, ${endX} ${endY}`);
        path.setAttribute('pathLength', '1');
        svg.appendChild(path);
        animations.push(path.animate(trailFrames, { duration, easing: 'linear', fill: 'both' }));
      }
      effects?.appendChild(svg);
      const arrival = document.createElement('div');
      arrival.className = 'boot-arrival-ring';
      Object.assign(arrival.style, { left: `${endX - 26}px`, top: `${endY - 26}px` });
      effects?.appendChild(arrival);
      animations.push(arrival.animate([
        { offset: 0, transform: 'scale(.45)', opacity: 0 },
        { offset: .74, transform: 'scale(.45)', opacity: 0 },
        { offset: .85, transform: 'scale(.85)', opacity: .75 },
        { offset: 1, transform: 'scale(1.75)', opacity: 0 },
      ], { duration, easing: 'linear', fill: 'both' }));
    }
    animations.push(splash.animate(reducedMotion ? [{ opacity: 1 }, { opacity: 0 }] : [
      { offset: 0, opacity: 1 }, { offset: .14, opacity: 1 },
      { offset: .46, opacity: .38 }, { offset: .84, opacity: 0 }, { offset: 1, opacity: 0 },
    ], {
      duration, easing: 'linear', fill: 'both',
    }));
    void Promise.allSettled(animations.map(animation => animation.finished)).then(cleanup);
  } catch {
    // A host without the animation API should still reveal a usable application.
    cleanup();
  }
}
