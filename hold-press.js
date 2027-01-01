export const HOLD_DURATION_MS = 400;

export function hasHeldLongEnough(startedAt, now, durationMs = HOLD_DURATION_MS) {
  return Number.isFinite(startedAt) && Number.isFinite(now) && now - startedAt >= durationMs;
}

export function getButtonHoldDuration(button, fallbackMs = HOLD_DURATION_MS) {
  const raw = button?.dataset?.holdDurationMs;
  if (raw === undefined || raw === null || raw === '') return fallbackMs;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallbackMs;
}

/**
 * Convert buttons marked with [data-hold-action] into press-and-hold controls.
 * A press is cancelled when released early, cancelled by the browser, or moved
 * outside the button. Pointer and keyboard users are both supported.
 */
export function installHoldToConfirm({ root = document, onConfirm, durationMs = HOLD_DURATION_MS } = {}) {
  if (!root?.addEventListener || typeof onConfirm !== 'function') {
    throw new TypeError('root and onConfirm are required.');
  }

  let active = null;
  const now = () => (globalThis.performance?.now?.() ?? Date.now());
  const closestButton = (target) => target?.closest?.('[data-hold-action]') ?? null;

  const stopVisuals = (state, completed = false) => {
    if (!state?.button) return;
    state.button.classList.remove('is-holding');
    state.button.classList.toggle('hold-complete', completed);
    if (completed) {
      state.button.style.setProperty('--hold-progress', '1');
      setTimeout(() => {
        state.button?.classList.remove('hold-complete');
        state.button?.style.removeProperty('--hold-progress');
      }, 260);
    } else {
      state.button.style.removeProperty('--hold-progress');
    }
  };

  const clear = (state = active, completed = false) => {
    if (!state) return;
    clearTimeout(state.timer);
    if (state.frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(state.frame);
    stopVisuals(state, completed);
    if (active === state) active = null;
  };

  const complete = (state) => {
    if (!state || active !== state || state.completed) return;
    state.completed = true;
    clear(state, true);
    onConfirm(state.button);
  };

  const animate = (state) => {
    if (active !== state || typeof requestAnimationFrame !== 'function') return;
    const tick = () => {
      if (active !== state) return;
      const progress = Math.min(1, (now() - state.startedAt) / state.durationMs);
      state.button.style.setProperty('--hold-progress', String(progress));
      if (progress >= 1) complete(state);
      else state.frame = requestAnimationFrame(tick);
    };
    state.frame = requestAnimationFrame(tick);
  };

  const begin = (button, source) => {
    if (!button || button.disabled || button.getAttribute('aria-disabled') === 'true') return;
    if (active) clear(active);
    const state = {
      button,
      source,
      startedAt: now(),
      durationMs: getButtonHoldDuration(button, durationMs),
      completed: false,
      timer: null,
      frame: 0,
    };
    active = state;
    button.classList.add('is-holding');
    button.style.setProperty('--hold-progress', '0');
    state.timer = setTimeout(() => complete(state), state.durationMs);
    animate(state);
  };

  const isInside = (button, x, y) => {
    const rect = button.getBoundingClientRect();
    return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
  };

  root.addEventListener('pointerdown', (event) => {
    const button = closestButton(event.target);
    if (!button || (event.pointerType === 'mouse' && event.button !== 0)) return;
    event.preventDefault();
    button.focus?.({ preventScroll: true });
    begin(button, { type: 'pointer', id: event.pointerId });
    try { button.setPointerCapture?.(event.pointerId); } catch { /* Pointer capture may be unavailable in embedded browsers. */ }
  });

  root.addEventListener('pointermove', (event) => {
    if (!active || active.source.type !== 'pointer' || active.source.id !== event.pointerId) return;
    if (!isInside(active.button, event.clientX, event.clientY)) clear(active);
  });

  root.addEventListener('pointerup', (event) => {
    if (!active || active.source.type !== 'pointer' || active.source.id !== event.pointerId) return;
    const state = active;
    const inside = isInside(state.button, event.clientX, event.clientY);
    if (inside && hasHeldLongEnough(state.startedAt, now(), state.durationMs)) complete(state);
    else clear(state);
  });

  root.addEventListener('pointercancel', (event) => {
    if (active?.source.type === 'pointer' && active.source.id === event.pointerId) clear(active);
  });

  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const button = closestButton(event.target);
    if (!button || event.repeat) return;
    event.preventDefault();
    begin(button, { type: 'keyboard', key: event.key });
  });

  root.addEventListener('keyup', (event) => {
    if (!active || active.source.type !== 'keyboard' || active.source.key !== event.key) return;
    const state = active;
    if (hasHeldLongEnough(state.startedAt, now(), state.durationMs)) complete(state);
    else clear(state);
    event.preventDefault();
  });

  root.addEventListener('contextmenu', (event) => {
    if (closestButton(event.target)) event.preventDefault();
  });

  const cancelOnBlur = () => clear(active);
  root.defaultView?.addEventListener('blur', cancelOnBlur);
  root.addEventListener('visibilitychange', () => {
    if (root.visibilityState === 'hidden') cancelOnBlur();
  });

  return () => {
    clear(active);
    root.defaultView?.removeEventListener('blur', cancelOnBlur);
  };
}
