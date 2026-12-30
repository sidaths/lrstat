import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { ArrowRight, ChevronDown, ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import previewAtlasUrl from 'world-atlas/countries-110m.json?url';
import { registerMercatorMap } from '../lib/chartOptions';
import { buildWorldGeoJson } from '../lib/geoLookup';
import { SHOWCASE_MAP, SHOWCASE_SLIDES as slides, showcaseHref, type ShowcaseSlide } from '../lib/showcaseSlides';
import type { ResolvedTheme } from '../types/photo';
import { ShowcaseSlideContent, ShowcaseViewSelector } from './ShowcaseSlideContent';
import { EXAMPLE_LINK_KEY } from './chartNavigation';

const AUTO_ADVANCE_MS = 4000;
const AUTO_RESUME_IDLE_MS = 3 * 60_000;
const CHART_HEIGHT = 340;
const SCROLL_TWEEN_MS = 340;
const EXTRA_SLIDE_SCROLL_MS = 125;
const PREVIEW_MAP_HEAD_START_MS = 500;
const SCROLL_SETTLE_DEBOUNCE_MS = 120;

const QUESTION_TOPICS = {
  hour: 'Shooting hours',
  picks: 'Picks at 50 mm',
  denoise: 'AI Denoise',
  exports: 'Exports by camera',
  countries: 'Country map',
  clusters: 'GPS clusters',
  keywords: 'Keywords on picks',
  yearCamera: 'Camera use by year',
  lenses: 'Lens use vs pick rate',
  focal: 'Focal lengths',
  isoByHour: 'ISO by hour',
  develop: 'Develop & AI by year',
  edits: 'Photos, edits & exports',
  first: 'Time to first export',
  batch: 'Batch adjustments',
} satisfies Record<ShowcaseSlide['id'], string>;

// Keep preview geometry out of the detailed 'world' registration and
// out of the atlas caches used for Travel and country inference.
let previewPromise: Promise<void> | undefined;

function ensurePreviewMap() {
  return previewPromise ??= fetch(previewAtlasUrl)
    .then(async response => {
      if (!response.ok) throw new Error('Cannot load preview atlas');
      registerMercatorMap(SHOWCASE_MAP, buildWorldGeoJson(await response.json()));
    })
    .catch(error => {
      previewPromise = undefined;
      throw error;
    });
}

type PreviewStatus = 'loading' | 'ready' | 'failed';
type ViewSelections = Partial<Record<ShowcaseSlide['id'], string>>;

function needsAtlas(slide: ShowcaseSlide) {
  return slide.id === 'countries' || slide.id === 'clusters';
}

function usePreviewMap(activeIdx: number, transitionSlides: number[] | null) {
  const [status, setStatus] = useState<PreviewStatus>('loading');
  const ready = status === 'ready';

  useEffect(() => {
    // Include maps the visitor will pass on the way to a selected question.
    // A failed atlas can retry on the next approach.
    if (ready || !slides.some((s, i) => needsAtlas(s) && (
      transitionSlides?.includes(i) ?? Math.abs(computeCyclicSlideOffset(i, activeIdx, slides.length)) <= 1
    ))) return;
    let cancelled = false;
    setStatus('loading');
    void ensurePreviewMap().then(
      () => { if (!cancelled) setStatus('ready'); },
      () => { if (!cancelled) setStatus('failed'); }
    );
    return () => { cancelled = true; };
  }, [activeIdx, ready, transitionSlides]);
  return status;
}

function SlidePreview({ slide, status, theme, viewId }: {
  slide: ShowcaseSlide;
  status: PreviewStatus;
  theme: ResolvedTheme;
  viewId?: string;
}) {
  if (needsAtlas(slide) && status !== 'ready') {
    return (
      <div className="gps-map-loading" style={{ blockSize: CHART_HEIGHT }}>
        {status === 'loading' ? 'Loading map…' : 'Map preview unavailable'}
      </div>
    );
  }
  return <ShowcaseSlideContent slide={slide} height={CHART_HEIGHT} theme={theme} viewId={viewId} />;
}

/**
 * Computes each slide's relative flex `order` around `anchor` so slides wrap
 * continuously in both directions without cloning DOM nodes.
 */
export function computeCyclicSlideOffset(
  index: number,
  anchor: number,
  count: number
): number {
  if (count <= 1) return 0;
  const half = Math.floor(count / 2);
  return ((((index - anchor + half) % count) + count) % count) - half;
}

function getInitialReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

/** Accessible, continuous-loop full-bleed scroll-snap chart carousel. */
export function ShowcaseCarousel({ theme }: { theme: ResolvedTheme }) {
  const [restoredSlide] = useState(() => typeof history === 'undefined' ? -1 :
    slides.findIndex(slide => slide.id === history.state?.welcomeExample?.slide));
  const initialSlide = Math.max(0, restoredSlide);
  const [activeIdx, setActiveIdx] = useState(initialSlide);
  const [transitionSlides, setTransitionSlides] = useState<number[] | null>(null);
  const previewStatus = usePreviewMap(activeIdx, transitionSlides);
  const previewStatusRef = useRef(previewStatus);
  previewStatusRef.current = previewStatus;
  const [explicitlyPaused, setExplicitlyPaused] = useState(() =>
    typeof history !== 'undefined' && history.state?.welcomeExample?.paused === true
  );
  const [heldByAction, setHeldByAction] = useState(false);
  const [passiveHoldExpired, setPassiveHoldExpired] = useState(false);
  const [views, setViews] = useState<ViewSelections>(() =>
    typeof history === 'undefined' ? {} : history.state?.welcomeExample?.views ?? {}
  );
  const [previewFocused, setPreviewFocused] = useState(false);
  const [stageVisible, setStageVisible] = useState(false);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(getInitialReducedMotion);
  const [announcement, setAnnouncement] = useState('');
  const [interactionTick, setInteractionTick] = useState(0);

  const pickerRef = useRef<HTMLSelectElement>(null);
  const pickerMayBeOpen = useRef(false);
  const idleTimerRef = useRef<number | null>(null);
  const lastActivityRef = useRef(0);
  const lastPointerRef = useRef<{ x: number; y: number; type: string } | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const exploreLink = useRef<HTMLAnchorElement>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const slideRefs = useRef<(HTMLDivElement | null)[]>([]);
  const activeIdxRef = useRef(activeIdx);
  activeIdxRef.current = activeIdx;
  const driftRef = useRef<Animation | null>(null);
  const tweenRafRef = useRef<number | null>(null);
  const overflowRestoreRafRef = useRef<number | null>(null);
  const scriptedScrollRef = useRef(false);
  const pendingNavSourceRef = useRef<'user' | 'auto' | null>(null);
  const lastProgrammaticLeftRef = useRef<number | null>(null);

  const cancelIdleTimer = useCallback(() => {
    if (idleTimerRef.current === null) return;
    window.clearTimeout(idleTimerRef.current);
    idleTimerRef.current = null;
  }, []);

  const recordActivity = useCallback(() => {
    lastActivityRef.current = performance.now();
    setPassiveHoldExpired(false);
    if (idleTimerRef.current !== null) return;

    const releaseWhenIdle = () => {
      const remaining = AUTO_RESUME_IDLE_MS - (performance.now() - lastActivityRef.current);
      const picker = pickerRef.current;
      // Older browsers cannot report an open native picker. Keep the hold
      // while a picker opened by mouse or keyboard retains focus there.
      const pickerOpen = picker && (CSS.supports('selector(:open)')
        ? picker.matches(':open')
        : pickerMayBeOpen.current && document.activeElement === picker);
      if (remaining > 0 || pickerOpen) {
        idleTimerRef.current = window.setTimeout(releaseWhenIdle, remaining > 0 ? remaining : 500);
        return;
      }
      idleTimerRef.current = null;
      setHeldByAction(false);
      setPassiveHoldExpired(true);
    };
    idleTimerRef.current = window.setTimeout(releaseWhenIdle, AUTO_RESUME_IDLE_MS);
  }, []);

  const holdForAction = useCallback(() => {
    setHeldByAction(true);
    recordActivity();
  }, [recordActivity]);

  const recordPointer = (event: PointerEvent, renew = true) => {
    const { clientX: x, clientY: y, pointerType: type } = event;
    const last = lastPointerRef.current;
    if (last?.x === x && last.y === y && last.type === type) return;
    lastPointerRef.current = { x, y, type };
    if (renew) recordActivity();
  };

  useEffect(() => cancelIdleTimer, [cancelIdleTimer]);


  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPrefersReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const threshold = 0.1;
    const observer = new IntersectionObserver(([entry]) => {
      setStageVisible(entry.intersectionRatio >= threshold);
    }, { threshold });
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  const getTargetScrollLeft = useCallback((idx: number): number | null => {
    const track = trackRef.current;
    const slide = slideRefs.current[idx];
    if (!track || !slide) return null;
    const centered = slide.offsetLeft + slide.offsetWidth / 2 - track.clientWidth / 2;
    const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
    return Math.max(0, Math.min(maxScroll, centered));
  }, []);

  const getClosestSlideIndex = useCallback((scrollLeft?: number): number => {
    const track = trackRef.current;
    if (!track) return activeIdxRef.current;

    const viewportCenter = (scrollLeft ?? track.scrollLeft) + track.clientWidth / 2;
    let bestIdx = 0;
    let bestDist = Infinity;

    for (let i = 0; i < slides.length; i++) {
      const slide = slideRefs.current[i];
      if (!slide) continue;
      const slideCenter = slide.offsetLeft + slide.offsetWidth / 2;
      const dist = Math.abs(slideCenter - viewportCenter);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    return bestIdx;
  }, []);

  const announceSlide = useCallback((idx: number) => {
    const slide = slides[idx];
    if (slide) {
      setAnnouncement(`Question ${idx + 1} of ${slides.length}: ${slide.title}`);
    }
  }, []);

  const cancelPendingOverflowRestore = useCallback(() => {
    if (overflowRestoreRafRef.current !== null) {
      window.cancelAnimationFrame(overflowRestoreRafRef.current);
      overflowRestoreRafRef.current = null;
    }
    const track = trackRef.current;
    if (track && track.style.overflowX) {
      track.style.overflowX = '';
    }
  }, []);

  const cancelActiveTween = useCallback(() => {
    if (tweenRafRef.current !== null) {
      window.cancelAnimationFrame(tweenRafRef.current);
      tweenRafRef.current = null;
    }
    cancelPendingOverflowRestore();
  }, [cancelPendingOverflowRestore]);

  const recenterTrackAround = useCallback(
    (anchorIdx: number, options?: { lockOverflow?: boolean; orderCenter?: number }) => {
      const track = trackRef.current;
      const anchorSlide = slideRefs.current[anchorIdx];
      const count = slides.length;
      if (!track || !anchorSlide || count <= 1) return;

      cancelPendingOverflowRestore();
      const prevSnap = track.style.scrollSnapType;
      const beforeLeft = anchorSlide.offsetLeft;
      const prevScrollLeft = track.scrollLeft;

      track.style.scrollSnapType = 'none';
      if (options?.lockOverflow) {
        track.style.overflowX = 'hidden';
      }

      const orderCenter = options?.orderCenter ?? anchorIdx;
      slideRefs.current.forEach((slide, idx) => {
        if (slide) slide.style.order = String(computeCyclicSlideOffset(idx, orderCenter, count));
      });

      const afterLeft = anchorSlide.offsetLeft;
      const compensated = prevScrollLeft + (afterLeft - beforeLeft);
      lastProgrammaticLeftRef.current = compensated;
      track.scrollLeft = compensated;
      track.style.scrollSnapType = prevSnap;

      if (options?.lockOverflow) {
        overflowRestoreRafRef.current = window.requestAnimationFrame(() => {
          overflowRestoreRafRef.current = window.requestAnimationFrame(() => {
            overflowRestoreRafRef.current = null;
            if (trackRef.current) {
              trackRef.current.style.overflowX = '';
            }
          });
        });
      }
    },
    [cancelPendingOverflowRestore]
  );

  useLayoutEffect(() => {
    const track = trackRef.current;
    const count = slides.length;
    if (!track || count <= 1) return;

    for (let i = 0; i < count; i++) {
      const slide = slideRefs.current[i];
      if (slide) {
        slide.style.order = String(computeCyclicSlideOffset(i, initialSlide, count));
      }
    }
    const initialLeft = getTargetScrollLeft(initialSlide);
    if (initialLeft !== null) {
      lastProgrammaticLeftRef.current = initialLeft;
      track.scrollLeft = initialLeft;
    }
  }, [getTargetScrollLeft, initialSlide]);

  useLayoutEffect(() => {
    if (restoredSlide < 0) return;
    const frame = requestAnimationFrame(() => {
      exploreLink.current?.focus({ preventScroll: true });
      exploreLink.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [restoredSlide]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    const supportsScrollEnd = 'onscrollend' in window;
    let rafId: number | null = null;
    let debounceTimer: number | null = null;

    const handleSettled = () => {
      if (tweenRafRef.current !== null) return;
      const settledIdx = getClosestSlideIndex();
      const navSource = pendingNavSourceRef.current;
      pendingNavSourceRef.current = null;
      scriptedScrollRef.current = false;
      lastProgrammaticLeftRef.current = null;

      setActiveIdx(settledIdx);
      recenterTrackAround(settledIdx, { lockOverflow: true });

      if (navSource === 'user') {
        announceSlide(settledIdx);
        setInteractionTick((t) => t + 1);
      }
    };

    const handleScroll = () => {
      if (tweenRafRef.current !== null) return;

      if (!scriptedScrollRef.current) {
        const isEcho =
          lastProgrammaticLeftRef.current !== null &&
          Math.abs(track.scrollLeft - lastProgrammaticLeftRef.current) <= 2;

        if (!isEcho) {
          if (pendingNavSourceRef.current === null) {
            pendingNavSourceRef.current = 'user';
            holdForAction();
          } else {
            recordActivity();
          }
          if (rafId === null) {
            rafId = window.requestAnimationFrame(() => {
              rafId = null;
              if (scriptedScrollRef.current) return;
              const closest = getClosestSlideIndex();
              setActiveIdx((prev) => (prev === closest ? prev : closest));
            });
          }
        }
      }

      if (!supportsScrollEnd) {
        if (debounceTimer !== null) {
          window.clearTimeout(debounceTimer);
        }
        debounceTimer = window.setTimeout(() => {
          debounceTimer = null;
          handleSettled();
        }, SCROLL_SETTLE_DEBOUNCE_MS);
      }
    };

    track.addEventListener('scroll', handleScroll, { passive: true });
    if (supportsScrollEnd) {
      track.addEventListener('scrollend', handleSettled, { passive: true });
    }

    let trackWidth = track.clientWidth;
    const ro = new ResizeObserver(() => {
      if (track.clientWidth === trackWidth) return;
      trackWidth = track.clientWidth;
      // A tween targets a pixel offset computed for the previous width.
      const interrupted = tweenRafRef.current !== null;
      if (interrupted) {
        cancelActiveTween();
        setTransitionSlides(null);
      }
      const targetLeft = getTargetScrollLeft(activeIdxRef.current);
      if (targetLeft !== null && Math.abs(track.scrollLeft - targetLeft) > 2) {
        lastProgrammaticLeftRef.current = targetLeft;
        track.scrollTo({ left: targetLeft, behavior: 'auto' });
      }
      if (interrupted) {
        handleSettled();
        track.style.scrollSnapType = '';
      }
    });
    ro.observe(track);

    return () => {
      cancelActiveTween();
      track.style.scrollSnapType = '';
      ro.disconnect();
      track.removeEventListener('scroll', handleScroll);
      if (supportsScrollEnd) {
        track.removeEventListener('scrollend', handleSettled);
      }
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
    };
  }, [
    announceSlide,
    cancelActiveTween,
    getClosestSlideIndex,
    getTargetScrollLeft,
    holdForAction,
    recenterTrackAround,
    recordActivity,
  ]);

  const goToSlide = useCallback(
    (targetIdx: number, source: 'user' | 'auto') => {
      const count = slides.length;
      if (count === 0) return;

      const wrap = (index: number) => ((index % count) + count) % count;
      const normalizedIdx = wrap(targetIdx);
      const track = trackRef.current;

      if (source === 'user') {
        holdForAction();
        setInteractionTick((t) => t + 1);
      }

      setActiveIdx(normalizedIdx);
      if (!track) return;

      // Keep snap suspended when replacing an unfinished scroll. Re-enabling
      // it even briefly would move to the nearest snap point before the retarget.
      track.style.scrollSnapType = 'none';
      cancelActiveTween();
      const driftX = driftRef.current ? new DOMMatrixReadOnly(getComputedStyle(track).transform).m41 : 0;
      const from = getClosestSlideIndex(track.scrollLeft - driftX);
      const offset = computeCyclicSlideOffset(normalizedIdx, from, count);

      const settle = () => {
        const targetLeft = getTargetScrollLeft(normalizedIdx);
        if (targetLeft !== null) {
          lastProgrammaticLeftRef.current = targetLeft;
          track.scrollLeft = targetLeft;
        }
        recenterTrackAround(normalizedIdx, { lockOverflow: true });
        track.style.scrollSnapType = '';
        setTransitionSlides(null);
        if (source === 'user') announceSlide(normalizedIdx);
      };

      if (prefersReducedMotion) {
        scriptedScrollRef.current = false;
        pendingNavSourceRef.current = null;
        settle();
        return;
      }

      const first = Math.min(0, offset) - 1;
      const last = Math.max(0, offset) + 1;
      const route = Array.from({ length: last - first + 1 }, (_, idx) => wrap(from + first + idx));
      const firstCard = slideRefs.current[route[0]];
      const lastCard = slideRefs.current[route[route.length - 1]];
      if (firstCard && lastCard && Number(lastCard.style.order) - Number(firstCard.style.order) !== last - first) {
        // Move only the wrap boundary, well outside both the visible cards
        // and the route. Compensate around the physical source, not the picker.
        recenterTrackAround(from, { orderCenter: wrap(from + Math.trunc(offset / 2)) });
      }

      const startLeft = track.scrollLeft - driftX;
      // An interrupted move can start partway between two centers. Keep any
      // additional cards already in the viewport until the replacement settles.
      const mounted = new Set(route);
      slideRefs.current.forEach((card, idx) => {
        if (card && card.offsetLeft < startLeft + track.clientWidth && card.offsetLeft + card.offsetWidth > startLeft) {
          mounted.add(idx);
        }
      });
      setTransitionSlides([...mounted]);

      const targetLeft = getTargetScrollLeft(normalizedIdx);
      if (targetLeft === null || Math.abs(targetLeft - startLeft) < 1) {
        scriptedScrollRef.current = false;
        pendingNavSourceRef.current = null;
        settle();
        return;
      }
      const delta = targetLeft - startLeft;

      scriptedScrollRef.current = true;
      pendingNavSourceRef.current = source;
      // Transfer the offset in the same frame. Waiting for React to remove
      // the old transform would count it twice at the start of the tween.
      driftRef.current?.cancel();
      track.scrollLeft = startLeft;
      const requestedAt = performance.now();
      const mapOnRoute = route.some(idx => needsAtlas(slides[idx]));
      const distance = Math.abs(offset);
      const duration = SCROLL_TWEEN_MS + Math.max(0, distance - 1) * EXTRA_SLIDE_SCROLL_MS;
      let startTime: number | undefined;

      const step = (now: number) => {
        if (startTime === undefined && mapOnRoute && previewStatusRef.current === 'loading' &&
          now - requestedAt < PREVIEW_MAP_HEAD_START_MS) {
          tweenRafRef.current = window.requestAnimationFrame(step);
          return;
        }
        startTime ??= now;
        const progress = Math.min(1, (now - startTime) / duration);
        const eased = source === 'auto' || distance > 1
          ? (1 - Math.cos(Math.PI * progress)) / 2
          : easeOutCubic(progress);
        const nextLeft = startLeft + delta * eased;
        lastProgrammaticLeftRef.current = nextLeft;
        track.scrollLeft = nextLeft;

        if (progress < 1) {
          tweenRafRef.current = window.requestAnimationFrame(step);
        } else {
          tweenRafRef.current = null;
          settle();
          scriptedScrollRef.current = false;
          pendingNavSourceRef.current = null;
        }
      };

      tweenRafRef.current = window.requestAnimationFrame(step);
    },
    [
      announceSlide,
      cancelActiveTween,
      getClosestSlideIndex,
      getTargetScrollLeft,
      holdForAction,
      prefersReducedMotion,
      recenterTrackAround,
    ]
  );

  const activeSlide = slides[activeIdx];
  const activeHref = showcaseHref(activeSlide.id, views[activeSlide.id]);
  const chartHovered = hoveredIdx === activeIdx &&
    (!needsAtlas(activeSlide) || previewStatus === 'ready');
  const heldByInspection = !passiveHoldExpired && (chartHovered || previewFocused);
  const showPause = !prefersReducedMotion && (explicitlyPaused || heldByAction || heldByInspection);
  const autoplayPaused = showPause || transitionSlides !== null || !stageVisible;

  useLayoutEffect(() => {
    if (prefersReducedMotion && tweenRafRef.current !== null) {
      goToSlide(activeIdxRef.current, pendingNavSourceRef.current ?? 'auto');
    }
  }, [goToSlide, prefersReducedMotion]);

  // One browser animation supplies both the slow movement and the clock.
  // Translating the track leaves snap positions and chart canvases alone.
  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track || prefersReducedMotion) return;
    const drift = track.animate(
      { transform: ['translateX(0)', 'translateX(max(-2.5%, -32px))'] },
      { duration: AUTO_ADVANCE_MS, fill: 'both' }
    );
    driftRef.current = drift;
    drift.onfinish = () => {
      // Keep focus in the carousel before the outgoing slide becomes inert.
      if (slideRefs.current[activeIdx]?.contains(document.activeElement)) {
        track.focus({ preventScroll: true });
      }
      goToSlide(activeIdx + 1, 'auto');
    };
    return () => {
      drift.onfinish = null;
      drift.cancel();
      driftRef.current = null;
    };
  }, [activeIdx, interactionTick, prefersReducedMotion, goToSlide]);

  useLayoutEffect(() => {
    const drift = driftRef.current;
    if (!drift) return;
    if (autoplayPaused) drift.pause();
    else if (drift.playState === 'paused') drift.play();
  }, [autoplayPaused, activeIdx, interactionTick, prefersReducedMotion]);

  return (
    <section
      className="showcase-carousel"
      aria-roledescription="carousel"
      aria-label="Example LRStat charts"
      onFocus={event => {
        const inspecting = Boolean(event.target.closest(
          '.carousel-question, .carousel-explore, .carousel-chart-wrap, .carousel-slide-views'
        ));
        setPreviewFocused(inspecting);
        if (inspecting) recordActivity();
      }}
      onPointerDownCapture={recordActivity}
      onKeyDownCapture={recordActivity}
      onWheelCapture={recordActivity}
      onPointerLeave={() => { lastPointerRef.current = null; }}
      onPointerMove={event => recordPointer(event, heldByAction || previewFocused || (
        event.target instanceof Element &&
        Boolean(event.target.closest('.carousel-slide[data-active=true] .carousel-chart-wrap'))
      ))}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setPreviewFocused(false);
      }}
    >
      <div ref={stageRef} className="carousel-stage">
        <div
          ref={trackRef}
          tabIndex={0}
          role="group"
          aria-label="Chart slides"
          className="carousel-track"
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return;
            if (e.key === 'ArrowLeft') {
              e.preventDefault();
              goToSlide(activeIdx - 1, 'user');
            } else if (e.key === 'ArrowRight') {
              e.preventDefault();
              goToSlide(activeIdx + 1, 'user');
            }
          }}
        >
          {slides.map((slide, idx) => {
            const isActive = idx === activeIdx;
            const interactive = isActive && transitionSlides === null;
            const viewId = views[slide.id] ?? slide.defaultViewId;
            const mounted = transitionSlides?.includes(idx) ??
              (Math.abs(computeCyclicSlideOffset(idx, activeIdx, slides.length)) <= 1);
            return (
              <div
                key={slide.id}
                ref={(el) => {
                  slideRefs.current[idx] = el;
                }}
                role="group"
                aria-roledescription="slide"
                aria-label={`${idx + 1} of ${slides.length}: ${slide.title}`}
                data-slide={slide.id}
                data-active={isActive ? 'true' : 'false'}
                className="carousel-slide"
                onClick={() => {
                  if (!isActive) goToSlide(idx, 'user');
                }}
              >
                <div className="carousel-slide-panel">
                  <div className="carousel-slide-header">
                    <div className="carousel-slide-titles">
                      <h4>{slide.title}</h4>
                      {!prefersReducedMotion && (
                        <span className="badge carousel-paused" role="img" aria-label="Preview paused"
                          data-visible={isActive && showPause}>
                          <Pause size={12} fill="currentColor" aria-hidden="true" /> Paused
                        </span>
                      )}
                      <p>{slide.caption}</p>
                    </div>
                  </div>
                  {slide.views && (
                    <div className="carousel-slide-views" inert={!interactive}>
                      <ShowcaseViewSelector
                        slide={slide}
                        viewId={viewId}
                        onChange={viewId => {
                          holdForAction();
                          setViews(current => ({ ...current, [slide.id]: viewId }));
                        }}
                      />
                    </div>
                  )}
                  <div
                    className="carousel-chart-wrap"
                    style={{ blockSize: CHART_HEIGHT }}
                    inert={!interactive}
                    onPointerEnter={e => {
                      if (interactive && e.pointerType !== 'touch') {
                        setHoveredIdx(idx);
                        recordPointer(e);
                      }
                    }}
                    onPointerLeave={e => {
                      if (e.pointerType !== 'touch') setHoveredIdx(current => current === idx ? null : current);
                    }}
                  >
                    {mounted && (
                      <SlidePreview slide={slide} status={previewStatus} theme={theme} viewId={viewId} />
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <p className="visually-hidden" role="status" aria-live="polite">
        {announcement}
      </p>

      <div className="carousel-footer-bar">
        <div className="carousel-nav-group">
          <button
            type="button"
            className="carousel-nav-btn carousel-nav-prev"
            aria-label="Previous chart"
            title="Previous chart"
            onClick={() => goToSlide(activeIdx - 1, 'user')}
          >
            <ChevronLeft size={16} aria-hidden="true" />
          </button>

          <div className="carousel-question-picker">
            <select
              ref={pickerRef}
              className="carousel-question"
              aria-label="Choose a chart question"
              value={activeSlide.id}
              onPointerDown={() => {
                pickerMayBeOpen.current = true;
                holdForAction();
              }}
              onKeyDown={event => {
                if (event.key === 'Escape') pickerMayBeOpen.current = false;
                if ([' ', 'Enter', 'F4'].includes(event.key) || (event.altKey && event.key === 'ArrowDown')) {
                  pickerMayBeOpen.current = true;
                  holdForAction();
                }
              }}
              onBlur={() => { pickerMayBeOpen.current = false; }}
              onChange={event => {
                pickerMayBeOpen.current = false;
                goToSlide(event.currentTarget.selectedIndex, 'user');
              }}
            >
              {slides.map(slide => <option key={slide.id} value={slide.id}>{QUESTION_TOPICS[slide.id]}</option>)}
            </select>
            <ChevronDown className="carousel-question-caret" size={14} aria-hidden="true" />
          </div>

          <button
            type="button"
            className="carousel-nav-btn carousel-nav-next"
            aria-label="Next chart"
            title="Next chart"
            onClick={() => goToSlide(activeIdx + 1, 'user')}
          >
            <ChevronRight size={16} aria-hidden="true" />
          </button>

          {!prefersReducedMotion && (
            <button
              type="button"
              className="carousel-nav-btn carousel-pause-btn"
              aria-label={explicitlyPaused ? 'Resume auto-advance' : 'Pause auto-advance'}
              title={explicitlyPaused ? 'Resume auto-advance' : 'Pause auto-advance'}
              aria-pressed={explicitlyPaused}
              onClick={() => {
                setExplicitlyPaused(!explicitlyPaused);
                if (explicitlyPaused) {
                  cancelIdleTimer();
                  setHeldByAction(false);
                  setPassiveHoldExpired(true);
                }
              }}
            >
              {explicitlyPaused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
            </button>
          )}
        </div>

        <a
          ref={exploreLink}
          className="carousel-nav-btn carousel-explore"
          href={activeHref}
          aria-label={`Explore this example: ${activeSlide.title}`}
          onClick={event => {
            if (event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
            history.replaceState({ ...history.state, welcomeExample: { slide: activeSlide.id, paused: explicitlyPaused, views } }, '', location.href);
            try { sessionStorage.setItem(EXAMPLE_LINK_KEY, activeHref); } catch { /* The link still works. */ }
          }}
        >
          Explore this example <ArrowRight size={14} aria-hidden="true" />
        </a>
      </div>
    </section>
  );
}
