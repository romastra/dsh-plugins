/**
 * Right-panel window fit.
 *
 * The built-in right sidebar opens as a grid track that pushes the
 * conversation narrower. This Client plugin keeps the conversation width
 * stable in the Desktop shell: when the panel opens in its normal (not
 * fullscreen) presentation it widens the Electron window by the panel width,
 * and when the panel closes it removes exactly that width again. Windows wider
 * than 65% of the display keep their geometry and just give the panel the room
 * it needs.
 *
 * The window resize is asynchronous (renderer -> main -> next frame), so the
 * layout would otherwise paint one frame with the conversation squeezed into
 * CENTER_MIN before the new viewport arrives, then a second frame with the
 * restored width. To avoid that, the frame's grid is frozen on the target
 * columns for the duration of the resize; the panel is clipped by the frame's
 * overflow until the window catches up. The freeze is released once the
 * matching resize has landed and the layout store has caught up.
 *
 * The panel's own slide and track easing are suppressed for the same reason:
 * with the window already resized they only rubber-band the conversation.
 *
 * Detection is the layout service the sidebar seat already uses to report its
 * presentation: `ctx.layout.openRightbar(track, fullscreen)` /
 * `ctx.layout.closeRightbar()`. Width comes from the frame's right column
 * (`[data-rightbar-col]`) and is cached, so a handle-dragged width is reused on
 * the next opening.
 */
window.__ModuleLoader__.load({
  id: '@local/rightbar-window-fit',
  factory() {
    /** Electron's BrowserWindow minimum width; never shrink below it. */
    const MIN_CONTENT_WIDTH = 520;
    /** The shipped right-panel minimum (layout px). */
    const MIN_PANEL = 300;
    /** The shipped right-panel default: 45% of the frame. */
    const DEFAULT_RATIO = 0.45;
    /** The shipped right-panel maximum ratio of the frame. */
    const MAX_RATIO = 0.7;
    /** The frame's toggle transition; the fallback matches reduced-motion mode. */
    const INSTANT_WINDOW_MS = 500;
    /** Suffix of the native transition is too slow for the growing window. */
    const RELEASE_DELAY_MS = 200;
    /** A requested resize that has not landed by then is treated as refused. */
    const RESIZE_TIMEOUT_MS = 6000;
    const STORAGE_KEY = 'dsh.rightbar-window-fit.v1';
    const VERSION = '1.4.1';
    const DEBUG = false;

    /**
     * `data-rightbar-fit-instant` is only present during this plugin's own
     * open/close handling, so the left sidebar, panel switches and user
     * resizes keep their normal motion. The dock rule removes the right
     * panel's slide in every path, because that slide is what visibly trails a
     * window that already changed width.
     *
     * `--rightbar-fit-columns` plus `data-rightbar-fit-freeze` pin the frame's
     * grid to the target layout while the OS window is being resized.
     */
    const CSS = [
      'html[data-rightbar-fit-instant] [data-animating],',
      'html[data-rightbar-fit-instant] [data-animating] [data-side],',
      'html[data-rightbar-fit-instant] [data-animating] [data-dockkit-host="dock"],',
      'html[data-rightbar-fit-instant] [data-animating] [data-dockkit-empty],',
      'html[data-rightbar-fit-instant] [data-animating] [data-dockkit-divider] {',
      '  transition: none !important;',
      '}',
      '[data-dockkit-host="dock"],',
      '[data-dockkit-empty],',
      '[data-dockkit-divider] {',
      '  transition: none !important;',
      '}',
      '[data-rightbar-fit-freeze] {',
      '  grid-template-columns: var(--rightbar-fit-columns) !important;',
      '}',
      'html[data-rightbar-fit-handle] [data-side="rightbar"] {',
      '  left: var(--rightbar-fit-handle-left) !important;',
      '}',
    ].join('\n');

    return {
      inject: ['layout'],
      apply(ctx) {
        const layout = ctx.get('layout');
        if (layout === undefined || typeof layout.openRightbar !== 'function' || typeof layout.closeRightbar !== 'function') return;

        const originalOpen = layout.openRightbar;
        const originalClose = layout.closeRightbar;

        /** Content width this plugin added to the window; 0 while not applied. */
        let grown = 0;
        /** Content width before the current growth. */
        let base = 0;
        /** Whether the panel is currently reported as shown. */
        let shown = false;
        /** Last observed normal panel width, or null before the first sighting. */
        let lastWidth = null;
        /** Current window transition, or null. */
        let transition = null;
        /** Monotonic token so stale asynchronous callbacks are ignored. */
        let generation = 0;
        /** Session-scoped state recovered after a page/plugin reload. */
        let saved = null;
        let freezeActive = false;
        let instantTimer = 0;
        let resizeTimer = 0;
        let settleTimer = 0;
        let landingTimer = 0;
        let observer = null;
        let handleFrame = 0;
        let handleFactor = 1;
        /** Toggle timestamps, used for the documented no-resize opening. */
        let gestureTimes = [];
        /** Bounded trace of transitions for diagnostics through Inspect. */
        const history = [];
        /** Window geometry baseline for interpreting user resizes. */
        let lastInner = window.innerWidth;
        let lastX = Math.round(window.screenX);
        let lastY = Math.round(window.screenY);
        /** Panel preference accumulated during one continuous right-edge drag. */
        let userPanelBase = 0;
        let lastUserResizeAt = 0;

        const style = document.createElement('style');
        style.textContent = CSS;
        document.head.append(style);

        const log = (...args) => {
          if (DEBUG) console.log('[rightbar-window-fit]', ...args);
        };

        const record = (event, extra) => {
          const current = transition;
          history.push({
            at: Date.now(),
            event,
            shown,
            grown,
            base,
            iw: Math.round(window.innerWidth),
            ow: Math.round(window.outerWidth),
            x: Math.round(window.screenX),
            state: current === null ? 'idle' : `${current.kind}:${current.stage}`,
            expected: current === null ? null : Math.round(current.expected),
            ...extra,
          });
          if (history.length > 200) history.shift();
        };

        // ------------------------------------------------------------------
        // Geometry and environment
        // ------------------------------------------------------------------

        const frameElement = () => {
          const column = document.querySelector('[data-rightbar-col]');
          return column === null ? null : column.parentElement;
        };

        const readColumns = () => {
          const frame = frameElement();
          if (frame === null) return null;
          const raw = getComputedStyle(frame).gridTemplateColumns.split(/\s+/).filter(Boolean);
          if (raw.length !== 3) return null;
          const values = raw.map(parseFloat);
          if (values.some(value => !Number.isFinite(value))) return null;
          const layoutWidth = values[0] + values[1] + values[2];
          if (!(layoutWidth > 0)) return null;
          // Browser-local zoom (ui-zoom) scales rendered boxes while the
          // computed grid tracks stay in layout px. The ratio keeps the two
          // spaces apart: the window grows in rendered px, the frozen grid is
          // written in layout px.
          const factor = window.innerWidth / layoutWidth;
          if (!Number.isFinite(factor) || factor < 0.5 || factor > 4) return null;
          return { raw, values, layoutWidth, factor };
        };

        const columnWidth = () => {
          const column = document.querySelector('[data-rightbar-col]');
          const width = column === null ? 0 : column.getBoundingClientRect().width;
          return Number.isFinite(width) ? width : 0;
        };

        const panelElement = () => {
          const panel = document.querySelector('[data-sidebar-right-panel]');
          if (panel === null) return null;
          return panel.getAttribute('data-sidebar-right-panel') === 'fullscreen' ? null : panel;
        };

        const panelBoxWidth = () => {
          const panel = panelElement();
          const width = panel === null ? 0 : panel.getBoundingClientRect().width;
          return Number.isFinite(width) ? width : 0;
        };

        const measureColumn = () => {
          const width = columnWidth();
          if (width >= MIN_PANEL) lastWidth = Math.round(width);
          return width;
        };

        const panelWidth = () => {
          const box = Math.round(panelBoxWidth());
          if (box >= 200) return box;
          const preferred = lastWidth ?? Math.round(window.innerWidth * DEFAULT_RATIO);
          const capped = Math.min(preferred, Math.round(window.innerWidth * MAX_RATIO));
          return Math.max(MIN_PANEL, capped);
        };

        const isMaximized = () => {
          const screenLeft = screen.availLeft ?? 0;
          return window.outerWidth >= screen.availWidth - 2 && window.screenX <= screenLeft + 2;
        };

        const roomRight = () => Math.max(0, (screen.availLeft ?? 0) + screen.availWidth - (window.screenX + window.outerWidth));

        const windowBorder = () => Math.max(0, Math.round(window.outerWidth - window.innerWidth));

        /**
         * Electron applies `resizeTo` as content bounds, so the outer frame
         * slides left by half its invisible border on every call; `moveTo`
         * restores that position but reapplies the outer width as content
         * width, which grows the content by the border. Resizing to the target
         * minus the border and then moving to the target position leaves the
         * content at the target width and the outer frame where it was.
         */
        const resizeKeepingPosition = (width, x, y) => {
          const border = windowBorder();
          const target = Math.max(MIN_CONTENT_WIDTH, Math.round(width));
          if (border <= 0) {
            window.resizeTo(target, window.innerHeight);
            return;
          }
          window.resizeTo(Math.max(MIN_CONTENT_WIDTH, target - border), window.innerHeight);
          window.moveTo(Math.round(x + border / 2), Math.round(y));
        };

        /**
         * Two window calls per resize must not interleave with another resize:
         * a rapid open/close otherwise leaves the frame at an arbitrary size and
         * position. Run one compensated resize at a time and keep only the
         * latest requested target queued behind it.
         */
        let windowOp = null;
        let windowOpNext = null;

        const startWindowOp = (target, x, y) => {
          windowOp = { target };
          resizeKeepingPosition(target, x, y);
          const deadline = performance.now() + 600;
          const check = () => {
            if (windowOp === null) return;
            if (Math.abs(window.innerWidth - target) <= 3 || performance.now() > deadline) {
              windowOp = null;
              const next = windowOpNext;
              windowOpNext = null;
              if (next !== null) startWindowOp(next.target, next.x, next.y);
            } else {
              window.setTimeout(check, 30);
            }
          };
          window.setTimeout(check, 30);
        };

        const requestWindowTarget = (target, x, y) => {
          if (windowOp !== null) {
            windowOpNext = { target, x, y };
            return;
          }
          startWindowOp(target, x, y);
        };

        const canGrowNow = (width) => {
          if (width < MIN_PANEL) return false;
          if (window.innerWidth < 768) return false;
          if (document.fullscreenElement !== null) return false;
          if (isMaximized()) return false;
          // Only a compact window earns the extra width.
          if (window.outerWidth > Math.round(screen.width * 0.65)) return false;
          const target = window.innerWidth + width;
          // The left sidebar changes presentation at these viewports; a frozen
          // grid would then disagree with the layout that follows.
          if ((window.innerWidth < 1024) !== (target < 1024)) return false;
          if ((window.innerWidth < 768) !== (target < 768)) return false;
          if (roomRight() < width) return false;
          return true;
        };

        // ------------------------------------------------------------------
        // Freeze and instant presentation
        // ------------------------------------------------------------------

        const setFrozenColumns = (sidebar, center, third) => {
          document.documentElement.style.setProperty('--rightbar-fit-columns', `${sidebar} ${center} ${third}px`);
        };

        const armFreeze = (sidebar, center, third) => {
          const frame = frameElement();
          if (frame === null) return false;
          setFrozenColumns(sidebar, center, third);
          frame.setAttribute('data-rightbar-fit-freeze', '');
          freezeActive = true;
          return true;
        };

        const releaseFreeze = () => {
          const frame = frameElement();
          if (frame !== null) frame.removeAttribute('data-rightbar-fit-freeze');
          document.documentElement.style.removeProperty('--rightbar-fit-columns');
          freezeActive = false;
        };

        const armInstant = () => {
          document.documentElement.setAttribute('data-rightbar-fit-instant', '');
          if (instantTimer !== 0) window.clearTimeout(instantTimer);
          instantTimer = window.setTimeout(() => {
            instantTimer = 0;
            document.documentElement.removeAttribute('data-rightbar-fit-instant');
          }, INSTANT_WINDOW_MS);
        };

        const releaseInstant = () => {
          if (instantTimer !== 0) {
            window.clearTimeout(instantTimer);
            instantTimer = 0;
          }
          document.documentElement.removeAttribute('data-rightbar-fit-instant');
        };

        // ------------------------------------------------------------------
        // Persisted state (page/plugin reload keeps the window grown)
        // ------------------------------------------------------------------

        const saveState = () => {
          try {
            if (grown > 0) sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ base, grown }));
            else sessionStorage.removeItem(STORAGE_KEY);
          } catch (_error) {
            // Storage is best effort; the window still works without it.
          }
        };

        const clearSaved = () => {
          try {
            sessionStorage.removeItem(STORAGE_KEY);
          } catch (_error) {
            // Ignore unavailable storage.
          }
        };

        const readSaved = () => {
          try {
            const raw = sessionStorage.getItem(STORAGE_KEY);
            if (raw === null) return null;
            const value = JSON.parse(raw);
            if (value === null || typeof value !== 'object') return null;
            if (typeof value.base !== 'number' || typeof value.grown !== 'number') return null;
            if (!(value.base > 0) || !(value.grown > 0)) return null;
            return { base: Math.round(value.base), grown: Math.round(value.grown) };
          } catch (_error) {
            return null;
          }
        };

        // ------------------------------------------------------------------
        // Width observation
        // ------------------------------------------------------------------

        const stopWatching = () => {
          if (observer !== null) {
            observer.disconnect();
            observer = null;
          }
        };

        const watchColumn = () => {
          stopWatching();
          const column = document.querySelector('[data-rightbar-col]');
          if (column !== null && typeof ResizeObserver === 'function') {
            observer = new ResizeObserver(() => {
              measureColumn();
            });
            observer.observe(column);
          }
          measureColumn();
        };

        // The shipped width handle is positioned from a mixed unit pair
        // (rendered viewport minus layout preference), so with browser zoom it
        // lands inside the panel. Track the panel's real left edge instead.
        const stopHandleTracking = () => {
          if (handleFrame !== 0) {
            window.cancelAnimationFrame(handleFrame);
            handleFrame = 0;
          }
          const root = document.documentElement;
          root.removeAttribute('data-rightbar-fit-handle');
          root.style.removeProperty('--rightbar-fit-handle-left');
        };

        const trackHandle = () => {
          handleFrame = 0;
          const panel = panelElement();
          if (panel === null) return;
          const left = panel.getBoundingClientRect().left / (handleFactor || 1);
          const value = `${Math.round(left * 100) / 100}px`;
          const root = document.documentElement;
          if (root.style.getPropertyValue('--rightbar-fit-handle-left') !== value) {
            root.style.setProperty('--rightbar-fit-handle-left', value);
            root.setAttribute('data-rightbar-fit-handle', '');
          }
          handleFrame = window.requestAnimationFrame(trackHandle);
        };

        const startHandleTracking = () => {
          const columns = readColumns();
          if (columns !== null) handleFactor = columns.factor;
          if (handleFrame === 0) handleFrame = window.requestAnimationFrame(trackHandle);
        };

        // ------------------------------------------------------------------
        // Transition state machine
        // ------------------------------------------------------------------

        const clearTimers = () => {
          if (resizeTimer !== 0) {
            window.clearTimeout(resizeTimer);
            resizeTimer = 0;
          }
          if (settleTimer !== 0) {
            window.clearTimeout(settleTimer);
            settleTimer = 0;
          }
          if (landingTimer !== 0) {
            window.clearInterval(landingTimer);
            landingTimer = 0;
          }
        };

        const landTransition = (current) => {
          if (current === null || current.stage !== 'resizing') return;
          current.stage = 'settling';
          if (resizeTimer !== 0) {
            window.clearTimeout(resizeTimer);
            resizeTimer = 0;
          }
          if (landingTimer !== 0) {
            window.clearInterval(landingTimer);
            landingTimer = 0;
          }
          settleTimer = window.setTimeout(() => settle(current.gen), RELEASE_DELAY_MS);
        };

        // Electron's renderer `resize` event can trail the new innerWidth by a
        // noticeable amount while the OS finishes a programmatic resize, so the
        // landing is also polled; whichever signal wins settles the transition.
        const pollLanding = () => {
          const current = transition;
          if (current === null || current.stage !== 'resizing') return;
          if (Math.abs(window.innerWidth - current.expected) <= 3) landTransition(current);
        };

        function finishTransition() {
          const finished = transition;
          clearTimers();
          transition = null;
          releaseFreeze();
          if (finished !== null && finished.kind === 'opening') {
            measureColumn();
            watchColumn();
            grown = Math.max(0, Math.round(window.innerWidth - base));
            saveState();
          } else if (finished !== null) {
            stopWatching();
            base = Math.round(window.innerWidth);
            grown = 0;
            clearSaved();
          } else {
            saveState();
          }
          record('finish', { kind: finished === null ? 'none' : finished.kind });
          log('finish', finished === null ? 'none' : finished.kind, 'grown=' + grown, 'base=' + base);
        }

        function abortTransition(reason) {
          const aborted = transition;
          clearTimers();
          transition = null;
          releaseFreeze();
          stopWatching();
          windowOp = null;
          windowOpNext = null;
          // Rebase to the actual window: a refused or superseded resize must
          // not leave a stale grown/base pair that makes the next open skip its
          // resize and the next close shrink below the base.
          base = Math.round(window.innerWidth);
          grown = 0;
          clearSaved();
          record('abort', { reason, kind: aborted === null ? 'none' : aborted.kind });
          log('abort', reason, 'grown=' + grown, 'base=' + base);
        }

        function settle(gen) {
          settleTimer = 0;
          const current = transition;
          if (current === null || current.gen !== gen || current.stage !== 'settling') return;
          // A stale predicted width would leave the conversation slightly off.
          // Correct it once the panel has rendered at the new viewport.
          if (current.kind === 'opening' && !current.corrected) {
            const actual = Math.round(panelBoxWidth());
            if (actual >= MIN_PANEL && Math.abs(actual - current.width) > 2) {
              const target = current.base + actual;
              if (target >= MIN_CONTENT_WIDTH && target <= window.innerWidth + roomRight()) {
                current.corrected = true;
                current.stage = 'resizing';
                current.width = actual;
                current.expected = target;
                grown = actual;
                lastWidth = actual;
                setFrozenColumns(current.sRaw, current.cRaw, actual / current.factor);
                requestWindowTarget(target, current.posX, current.posY);
                saveState();
                resizeTimer = window.setTimeout(() => abortTransition('timeout'), RESIZE_TIMEOUT_MS);
                landingTimer = window.setInterval(pollLanding, 50);
                log('correct', 'actual=' + actual, 'target=' + target);
                return;
              }
            }
          }
          finishTransition();
        }

        function onResize() {
          const columns = readColumns();
          if (columns !== null) handleFactor = columns.factor;
          const current = transition;
          const inner = window.innerWidth;
          const x = Math.round(window.screenX);
          const y = Math.round(window.screenY);
          if (current !== null) {
            if (current.stage === 'resizing') {
              if (Math.abs(inner - current.expected) <= 3) {
                record('resize-land');
                landTransition(current);
              } else {
                // The compensated resize lands in two steps and a superseded
                // transition can still deliver its own size; wait for the exact
                // final size and let the watchdog release a real failure.
                record('resize-other');
              }
            }
            lastInner = inner;
            lastX = x;
            lastY = y;
            return;
          }
          const delta = inner - lastInner;
          const moved = Math.abs(x - lastX) > 2 || Math.abs(y - lastY) > 2;
          lastInner = inner;
          lastX = x;
          lastY = y;
          if (windowOp !== null) return;
          if (!shown) {
            // With no panel the window width is the new closed base.
            if (Math.abs(delta) >= 2) {
              base = inner;
              grown = 0;
              saveState();
            }
            return;
          }
          if (columns === null) return;
          const panel = panelElement();
          if (panel === null) return;
          if (moved) {
            // The top-left moved: a real window resize, the panel keeps its
            // width and the closed base follows the new window.
            const actual = Math.round(panel.getBoundingClientRect().width);
            base = Math.max(MIN_CONTENT_WIDTH, inner - actual);
            grown = Math.max(0, inner - base);
            saveState();
            record('user-resize-window', { delta });
            return;
          }
          if (Math.abs(delta) < 2) return;
          // A right-edge drag (top-left fixed) is a panel resize: the window
          // already grew/shrunk by delta, so grow/shrink the panel by the same
          // amount and the conversation keeps its width.
          const styleWidth = Number.parseFloat(panel.style.width);
          if (!Number.isFinite(styleWidth)) return;
          const now = Date.now();
          if (now - lastUserResizeAt > 400 || !(userPanelBase > 0)) userPanelBase = styleWidth;
          lastUserResizeAt = now;
          userPanelBase = Math.max(MIN_PANEL, userPanelBase + delta / columns.factor);
          try {
            layout.panels.setRightbar(userPanelBase);
          } catch (_error) {
            return;
          }
          const expected = userPanelBase * columns.factor;
          base = Math.max(MIN_CONTENT_WIDTH, Math.round(inner - expected));
          grown = Math.max(0, Math.round(inner - base));
          saveState();
          record('user-resize-panel', { delta, pref: Math.round(userPanelBase) });
          window.requestAnimationFrame(() => {
            const live = panelElement();
            if (live === null) return;
            const actual = Math.round(live.getBoundingClientRect().width);
            base = Math.max(MIN_CONTENT_WIDTH, Math.round(window.innerWidth - actual));
            grown = Math.max(0, Math.round(window.innerWidth - base));
            saveState();
          });
        }

        const beginTransition = (next) => {
          clearTimers();
          generation += 1;
          next.gen = generation;
          transition = next;
          resizeTimer = window.setTimeout(() => abortTransition('timeout'), RESIZE_TIMEOUT_MS);
          landingTimer = window.setInterval(pollLanding, 50);
        };

        // ------------------------------------------------------------------
        // Reload recovery
        // ------------------------------------------------------------------

        const adoptReload = (state) => {
          saved = null;
          grown = state.grown;
          base = state.base;
          saveState();
          watchColumn();
          log('adopt', 'grown=' + grown, 'base=' + base);
        };

        // ------------------------------------------------------------------
        // Layout service wrappers
        // ------------------------------------------------------------------

        const openWrapper = function (track, fullscreen) {
          shown = true;
          armInstant();
          startHandleTracking();
          {
            const now = Date.now();
            gestureTimes = gestureTimes.filter(time => now - time <= 1000);
            gestureTimes.push(now);
          }

          if (grown > 0) return originalOpen.call(this, track, fullscreen);

          const columns = readColumns();
          const width = panelWidth();
          record('open-request', { track, fullscreen, width });
          // A documented alternative: three toggles inside one second open the
          // panel without touching the window; the next open fits again.
          const gesture = gestureTimes.length === 3;
          if (gesture) {
            gestureTimes = [];
            record('gesture-open-no-resize', { width });
          }
          if (gesture || track !== true || fullscreen === true || columns === null || !canGrowNow(width)) {
            if (!gesture) record('open-skip');
            return originalOpen.call(this, track, fullscreen);
          }
          if (!armFreeze(columns.raw[0], columns.raw[1], width / columns.factor)) {
            return originalOpen.call(this, track, fullscreen);
          }

          const baseWidth = window.innerWidth;
          const posX = transition !== null ? transition.posX : Math.round(window.screenX);
          const posY = transition !== null ? transition.posY : Math.round(window.screenY);
          let result;
          try {
            result = originalOpen.call(this, track, fullscreen);
          } catch (error) {
            releaseFreeze();
            throw error;
          }
          grown = width;
          base = baseWidth;
          beginTransition({
            kind: 'opening',
            base: baseWidth,
            expected: baseWidth + width,
            width,
            posX,
            posY,
            sRaw: columns.raw[0],
            cRaw: columns.raw[1],
            factor: columns.factor,
            stage: 'resizing',
            corrected: false,
            fromGrown: 0,
          });
          requestWindowTarget(baseWidth + width, posX, posY);
          record('open-grow', { target: baseWidth + width });
          saveState();
          watchColumn();
          log('open', 'width=' + width, 'base=' + baseWidth);
          return result;
        };

        const closeWrapper = function () {
          shown = false;
          armInstant();
          stopHandleTracking();
          {
            const now = Date.now();
            gestureTimes = gestureTimes.filter(time => now - time <= 1000);
            gestureTimes.push(now);
          }
          if (grown <= 0) {
            stopWatching();
            clearSaved();
            record('close-noop');
            return originalClose.call(this);
          }
          measureColumn();
          const columns = readColumns();
          // A rapid close can arrive while the opening resize is still in
          // flight; the stable base of that transition is the only safe target.
          const stableBase = transition !== null && transition.base > 0 ? transition.base : window.innerWidth - grown;
          const target = stableBase;
          if (columns === null || target < MIN_CONTENT_WIDTH) {
            grown = 0;
            stopWatching();
            clearSaved();
            return originalClose.call(this);
          }
          const fromGrown = grown;
          const targetLayout = target / columns.factor;
          const targetCenter = Math.max(0, targetLayout - columns.values[0]);
          if (!armFreeze(columns.raw[0], `${targetCenter}px`, 0)) {
            grown = 0;
            stopWatching();
            clearSaved();
            return originalClose.call(this);
          }
          let result;
          try {
            result = originalClose.call(this);
          } catch (error) {
            releaseFreeze();
            throw error;
          }
          grown = 0;
          base = target;
          const posX = transition !== null ? transition.posX : Math.round(window.screenX);
          const posY = transition !== null ? transition.posY : Math.round(window.screenY);
          beginTransition({
            kind: 'closing',
            base: target,
            expected: target,
            width: 0,
            posX,
            posY,
            sRaw: columns.raw[0],
            cRaw: null,
            factor: columns.factor,
            stage: 'resizing',
            corrected: true,
            fromGrown,
          });
          requestWindowTarget(target, posX, posY);
          clearSaved();
          record('close-grow', { target, fromGrown });
          stopWatching();
          log('close', 'from=' + fromGrown, 'target=' + target);
          return result;
        };

        layout.openRightbar = openWrapper;
        layout.closeRightbar = closeWrapper;

        const onPointerDown = (event) => {
          const target = event.target;
          if (!(target instanceof Element)) return;
          if (target.closest('[data-side="rightbar"]') === null) return;
          if (transition !== null) abortTransition('handle-drag');
          else releaseFreeze();
        };

        window.addEventListener('resize', onResize);
        document.addEventListener('pointerdown', onPointerDown, true);

        // A live install or reload can find the panel already open: recover the
        // session state when it matches, otherwise only learn the width.
        saved = readSaved();
        try {
          const sidebar = ctx.get('sidebarRight');
          const expanded = sidebar !== undefined && typeof sidebar.isExpanded === 'function' && sidebar.isExpanded();
          if (expanded) shown = true;
          if (expanded) startHandleTracking();
          if (saved !== null) {
            const matches = Math.abs(window.innerWidth - (saved.base + saved.grown)) <= 3;
            if (matches && expanded) {
              adoptReload(saved);
            } else if (matches) {
              // A page reload keeps the grown window while the layout store
              // starts over; shrink first so the restored panel is sized and
              // grown from the base width again.
              resizeKeepingPosition(saved.base, Math.round(window.screenX), Math.round(window.screenY));
              saved = null;
              clearSaved();
            } else {
              saved = null;
              clearSaved();
            }
          }
          if (expanded && grown === 0) watchColumn();
        } catch (_error) {
          // The sidebar service is optional; the layout hook still works.
        }

        // ------------------------------------------------------------------
        // Read-only diagnostics
        // ------------------------------------------------------------------

        const statusSnapshot = () => ({
          version: VERSION,
          build: '1.4.1-65i',
          state: transition === null ? 'idle' : `${transition.kind}:${transition.stage}`,
          grown,
          base,
          shown,
          freeze: freezeActive,
          lastWidth,
          panelWidth: Math.round(panelBoxWidth()),
          columnWidth: Math.round(columnWidth()),
          centerWidth: (() => {
            const column = document.querySelector('[data-rightbar-col]');
            const center = column === null ? null : column.previousElementSibling;
            return center === null ? 0 : Math.round(center.getBoundingClientRect().width);
          })(),
          geometry: (() => {
            const columns = readColumns();
            return columns === null ? null : { layoutWidth: columns.layoutWidth, factor: columns.factor };
          })(),
          wouldGrow: transition === null && canGrowNow(panelWidth()),
          maximized: isMaximized(),
          window: {
            innerWidth: window.innerWidth,
            innerHeight: window.innerHeight,
            outerWidth: window.outerWidth,
            screenX: window.screenX,
            screenWidth: screen.width,
            screenHeight: screen.height,
          },
          transition: transition === null ? null : {
            kind: transition.kind,
            stage: transition.stage,
            expected: transition.expected,
            width: transition.width,
            corrected: transition.corrected,
          },
          saved: readSaved(),
          history: history.slice(-120),
        });

        ctx.inject(['cordisInspect'], (scope) => {
          scope.effect(() => scope.get('cordisInspect').register({
            manifest: {
              id: 'RightbarWindowFit',
              description: 'Read-only right-panel window-fit state; no window or layout operations.',
              methods: [{
                name: 'status',
                description: 'Read the loaded version, transition state and window geometry.',
                inputSchema: { type: 'object', properties: {}, additionalProperties: false },
                outputSchema: { type: 'object', description: 'Window-fit plugin state.' },
              }],
            },
            async query(method) {
              if (method !== 'status') throw new Error('Unknown method.');
              return statusSnapshot();
            },
          }));
        });

        // ------------------------------------------------------------------
        // Teardown
        // ------------------------------------------------------------------

        ctx.effect(() => () => {
          clearTimers();
          transition = null;
          releaseFreeze();
          releaseInstant();
          stopWatching();
          stopHandleTracking();
          if (layout.openRightbar === openWrapper) layout.openRightbar = originalOpen;
          if (layout.closeRightbar === closeWrapper) layout.closeRightbar = originalClose;
          if (grown > 0) {
            const target = Math.max(MIN_CONTENT_WIDTH, window.innerWidth - grown);
            grown = 0;
            windowOp = null;
            windowOpNext = null;
            resizeKeepingPosition(target, Math.round(window.screenX), Math.round(window.screenY));
          }
          clearSaved();
          window.removeEventListener('resize', onResize);
          document.removeEventListener('pointerdown', onPointerDown, true);
          style.remove();
        });
      },
    };
  },
});
