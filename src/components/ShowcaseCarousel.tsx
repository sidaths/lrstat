import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import previewAtlasUrl from 'world-atlas/countries-110m.json?url';
import { registerMercatorMap } from '../lib/chartOptions';
import { buildWorldGeoJson } from '../lib/geoLookup';
import { SHOWCASE_MAP, SHOWCASE_SLIDES as slides, showcaseHref, type ShowcaseSlide } from '../lib/showcaseSlides';
import type { ResolvedTheme } from '../types/photo';
import { EChartCard } from './EChart';
import { EXAMPLE_LINK_KEY } from './chartNavigation';

const AUTO_ADVANCE_MS = 4000;
const CHART_HEIGHT = 340;
const SCROLL_TWEEN_MS = 340;
const SCROLL_SETTLE_DEBOUNCE_MS = 120;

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

function needsAtlas(slide: ShowcaseSlide) {
  return slide.id === 'countries' || slide.id === 'clusters';
}

function usePreviewMap(activeIdx: number) {
  const [status, setStatus] = useState<PreviewStatus>('loading');
  const ready = status === 'ready';

  useEffect(() => {
    // If preloading fails, retry when the map becomes the active card.
    if (ready || !slides.some((s, i) =>
      needsAtlas(s) && Math.abs(computeCyclicSlideOffset(i, activeIdx, slides.length)) <= 1
    )) return;
    let cancelled = false;
    setStatus('loading');
    void ensurePreviewMap().then(
      () => { if (!cancelled) setStatus('ready'); },
      () => { if (!cancelled) setStatus('failed'); }
    );
    return () => { cancelled = true; };
  }, [activeIdx, ready]);
  return status;
}

function SlideChart({ slide, status, theme }: {
  slide: ShowcaseSlide;
  status: PreviewStatus;
  theme: ResolvedTheme;
}) {
  const option = useMemo(() => slide.build(theme), [slide, theme]);
  if (needsAtlas(slide) && status !== 'ready') {
    return (
      <div className="gps-map-loading" style={{ blockSize: CHART_HEIGHT }}>
        {status === 'loading' ? 'Loading map…' : 'Map preview unavailable'}
      </div>
    );
  }
  return <EChartCard bare height={CHART_HEIGHT} option={option} title={slide.title} />;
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
  const previewStatus = usePreviewMap(activeIdx);
  const [outgoingNeighbour, setOutgoingNeighbour] = useState<number | null>(null);
  const [paused, setPaused] = useState(() => typeof history !== 'undefined' && history.state?.welcomeExample?.paused === true);
  const [markersFocused, setMarkersFocused] = useState(false);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(getInitialReducedMotion);
  const [announcement, setAnnouncement] = useState('');
  const [interactionTick, setInteractionTick] = useState(0);

  const exploreLink = useRef<HTMLAnchorElement>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const slideRefs = useRef<(HTMLDivElement | null)[]>([]);
  const activeIdxRef = useRef(activeIdx);
  activeIdxRef.current = activeIdx;
  const anchorIdxRef = useRef(initialSlide);
  const driftRef = useRef<Animation | null>(null);
  const tweenRafRef = useRef<number | null>(null);
  const overflowRestoreRafRef = useRef<number | null>(null);
  const scriptedScrollRef = useRef(false);
  const pendingNavSourceRef = useRef<'user' | 'auto' | null>(null);
  const lastProgrammaticLeftRef = useRef<number | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPrefersReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const getTargetScrollLeft = useCallback((idx: number): number | null => {
    const track = trackRef.current;
    const slide = slideRefs.current[idx];
    if (!track || !slide) return null;
    const centered = slide.offsetLeft + slide.offsetWidth / 2 - track.clientWidth / 2;
    const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
    return Math.max(0, Math.min(maxScroll, centered));
  }, []);

  const getClosestSlideIndex = useCallback((): number => {
    const track = trackRef.current;
    if (!track) return activeIdxRef.current;

    const viewportCenter = track.scrollLeft + track.clientWidth / 2;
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
      setAnnouncement(`Slide ${idx + 1} of ${slides.length}: ${slide.title}`);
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
    const track = trackRef.current;
    if (track && track.style.scrollSnapType) {
      track.style.scrollSnapType = '';
    }
  }, [cancelPendingOverflowRestore]);

  const recenterTrackAround = useCallback(
    (anchorIdx: number, options?: { lockOverflow?: boolean }) => {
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

      for (let i = 0; i < count; i++) {
        const slide = slideRefs.current[i];
        if (!slide) continue;
        slide.style.order = String(computeCyclicSlideOffset(i, anchorIdx, count));
      }

      const afterLeft = anchorSlide.offsetLeft;
      const compensated = prevScrollLeft + (afterLeft - beforeLeft);
      lastProgrammaticLeftRef.current = compensated;
      track.scrollLeft = compensated;
      track.style.scrollSnapType = prevSnap;
      anchorIdxRef.current = anchorIdx;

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
    anchorIdxRef.current = initialSlide;
  }, [getTargetScrollLeft, initialSlide]);

  useLayoutEffect(() => {
    if (restoredSlide < 0) return;
    const frame = requestAnimationFrame(() => {
      exploreLink.current?.focus({ preventScroll: true });
      exploreLink.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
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
          }
          if (rafId === null) {
            rafId = window.requestAnimationFrame(() => {
              rafId = null;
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
        setOutgoingNeighbour(null);
      }
      const targetLeft = getTargetScrollLeft(activeIdxRef.current);
      if (targetLeft !== null && Math.abs(track.scrollLeft - targetLeft) > 2) {
        lastProgrammaticLeftRef.current = targetLeft;
        track.scrollTo({ left: targetLeft, behavior: 'auto' });
      }
      if (interrupted) handleSettled();
    });
    ro.observe(track);

    return () => {
      cancelActiveTween();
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
    recenterTrackAround,
  ]);

  const goToSlide = useCallback(
    (targetIdx: number, source: 'user' | 'auto') => {
      const count = slides.length;
      if (count === 0) return;

      const normalizedIdx = ((targetIdx % count) + count) % count;
      const track = trackRef.current;

      if (source === 'user') {
        setInteractionTick((t) => t + 1);
      }

      cancelActiveTween();
      setOutgoingNeighbour(null);

      // Re-anchor around the currently centered slide before jumping if target sits at the cyclic seam
      if (Math.abs(computeCyclicSlideOffset(normalizedIdx, anchorIdxRef.current, count)) >= Math.floor((count - 1) / 2)) {
        recenterTrackAround(getClosestSlideIndex(), { lockOverflow: false });
      }

      setActiveIdx(normalizedIdx);
      const targetLeft = getTargetScrollLeft(normalizedIdx);

      if (!track || targetLeft === null) {
        if (source === 'user') {
          announceSlide(normalizedIdx);
        }
        return;
      }

      // Count the drift in the visible position even if the user clicks
      // the current marker to bring the slide back to centre.
      const driftX = driftRef.current ? new DOMMatrixReadOnly(getComputedStyle(track).transform).m41 : 0;
      const startLeft = track.scrollLeft - driftX;
      const delta = targetLeft - startLeft;

      // A marker or rapid key presses can jump over unmounted charts.
      // Use the actual position as an earlier tween may be incomplete.
      const from = getClosestSlideIndex();
      const offset = computeCyclicSlideOffset(normalizedIdx, from, count);
      if (Math.abs(delta) < 1 || prefersReducedMotion || Math.abs(offset) > 1) {
        scriptedScrollRef.current = false;
        pendingNavSourceRef.current = null;
        if (Math.abs(delta) >= 1) {
          lastProgrammaticLeftRef.current = targetLeft;
          track.scrollTo({ left: targetLeft, behavior: 'auto' });
        }
        recenterTrackAround(normalizedIdx, { lockOverflow: true });
        if (source === 'user') {
          announceSlide(normalizedIdx);
        }
        return;
      }

      // The far edge of the outgoing window is visible until we scroll.
      setOutgoingNeighbour((from - offset + count) % count);
      scriptedScrollRef.current = true;
      pendingNavSourceRef.current = source;
      // Suspend scroll-snap during the rAF tween so the browser doesn't fight intermediate frames
      track.style.scrollSnapType = 'none';
      // Transfer the offset in the same frame. Waiting for React to remove
      // the old transform would count it twice at the start of the tween.
      driftRef.current?.cancel();
      track.scrollLeft = startLeft;
      const startTime = performance.now();

      const step = (now: number) => {
        const elapsed = now - startTime;
        const progress = Math.min(1, elapsed / SCROLL_TWEEN_MS);
        const eased = source === 'auto'
          ? (1 - Math.cos(Math.PI * progress)) / 2
          : easeOutCubic(progress);
        const nextLeft = startLeft + delta * eased;
        lastProgrammaticLeftRef.current = nextLeft;
        track.scrollLeft = nextLeft;

        if (progress < 1) {
          tweenRafRef.current = window.requestAnimationFrame(step);
        } else {
          tweenRafRef.current = null;
          setOutgoingNeighbour(null);
          track.scrollLeft = targetLeft;
          lastProgrammaticLeftRef.current = targetLeft;
          track.style.scrollSnapType = '';
          scriptedScrollRef.current = false;
          pendingNavSourceRef.current = null;
          recenterTrackAround(normalizedIdx, { lockOverflow: true });
          if (source === 'user') {
            announceSlide(normalizedIdx);
          }
        }
      };

      tweenRafRef.current = window.requestAnimationFrame(step);
    },
    [
      announceSlide,
      cancelActiveTween,
      getClosestSlideIndex,
      getTargetScrollLeft,
      prefersReducedMotion,
      recenterTrackAround,
    ]
  );

  // Hold the active slide during chart inspection or keyboard selection.
  const chartHovered = hoveredIdx === activeIdx &&
    (!needsAtlas(slides[activeIdx]) || previewStatus === 'ready');
  const autoplayPaused = paused || chartHovered || markersFocused;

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
    drift.onfinish = () => goToSlide(activeIdx + 1, 'auto');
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
    >
      <div className="carousel-stage">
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
            const nearby = Math.abs(computeCyclicSlideOffset(idx, activeIdx, slides.length)) <= 1;
            const showPause = isActive && autoplayPaused && !prefersReducedMotion;
            return (
              <div
                key={slide.id}
                ref={(el) => {
                  slideRefs.current[idx] = el;
                }}
                role="group"
                aria-roledescription="slide"
                aria-label={`${idx + 1} of ${slides.length}`}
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
                      <p>{slide.caption}</p>
                    </div>
                    <div className="carousel-slide-badges">
                      <span className="badge carousel-paused" style={{ visibility: showPause ? 'visible' : 'hidden' }}>
                        <Pause size={12} fill="currentColor" aria-hidden="true" /> Paused
                      </span>
                      <span className="badge">Sample Data</span>
                    </div>
                  </div>
                  <div
                    className="carousel-chart-wrap"
                    style={{ blockSize: CHART_HEIGHT }}
                    inert={!isActive}
                    onPointerEnter={e => {
                      if (isActive && e.pointerType !== 'touch') setHoveredIdx(idx);
                    }}
                    onPointerLeave={e => {
                      if (e.pointerType !== 'touch') setHoveredIdx(current => current === idx ? null : current);
                    }}
                  >
                    {(nearby || idx === outgoingNeighbour) && (
                      <SlideChart slide={slide} status={previewStatus} theme={theme} />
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

          <nav className="carousel-markers" aria-label="Choose a chart slide"
            onFocus={event => {
              if (event.target.matches(':focus-visible')) setMarkersFocused(true);
            }}
            onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setMarkersFocused(false); }}
            onKeyDown={event => {
              let next: number;
              switch (event.key) {
                case 'ArrowLeft': next = (activeIdx - 1 + slides.length) % slides.length; break;
                case 'ArrowRight': next = (activeIdx + 1) % slides.length; break;
                case 'Home': next = 0; break;
                case 'End': next = slides.length - 1; break;
                default: return;
              }
              event.preventDefault();
              setMarkersFocused(true);
              event.currentTarget.querySelectorAll('button')[next].focus();
              goToSlide(next, 'user');
            }}>
            {slides.map((slide, idx) => (
              <button
                key={slide.id}
                type="button"
                className="carousel-marker"
                tabIndex={activeIdx === idx ? 0 : -1}
                aria-label={`Go to slide ${idx + 1}: ${slide.title}`}
                aria-current={activeIdx === idx ? 'true' : undefined}
                onClick={() => goToSlide(idx, 'user')}
              />
            ))}
          </nav>

          <button
            type="button"
            className="carousel-nav-btn carousel-nav-next"
            aria-label="Next chart"
            title="Next chart"
            onClick={() => goToSlide(activeIdx + 1, 'user')}
          >
            <ChevronRight size={16} aria-hidden="true" />
          </button>

          <button
            type="button"
            className="carousel-nav-btn carousel-pause-btn"
            aria-label={paused ? 'Resume auto-advance' : 'Pause auto-advance'}
            title={paused ? 'Resume auto-advance' : 'Pause auto-advance'}
            aria-pressed={paused}
            onClick={() => setPaused((p) => !p)}
          >
            {paused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
          </button>
        </div>

        <a
          ref={exploreLink}
          className="carousel-nav-btn carousel-explore"
          href={showcaseHref(slides[activeIdx].id)}
          aria-label={`Explore this example: ${slides[activeIdx].title}`}
          onClick={event => {
            if (event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
            const slide = slides[activeIdx];
            history.replaceState({ ...history.state, welcomeExample: { slide: slide.id, paused } }, '', location.href);
            try { sessionStorage.setItem(EXAMPLE_LINK_KEY, showcaseHref(slide.id)); } catch { /* The link still works. */ }
          }}
        >
          Explore this example <ArrowRight size={14} aria-hidden="true" />
        </a>
      </div>
    </section>
  );
}
