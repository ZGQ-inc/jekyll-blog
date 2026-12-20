// ==============================================================================
// Material Design 3 Animated Media Controller
// Handles:
// 1. MP4 / WebM <video> scroll-to-play autoplay (always muted when autoplay=true,
//    pauses when offscreen or tab hidden, respects prefers-reduced-motion)
//    + theme-aware alpha checkerboard (alpha=false) + ambient floating controls
// 2. Animated WebP / AVIF (.md3-anim-media) scroll-to-play, canvas freeze frame,
//    replay, alpha checkerboard toggle, and lightbox integration (NO GIF)
// 3. Animated WebP / SVG inline stickers (.inline-sticker) near-viewport autoplay
//    (rootMargin: '240px 0px'), inline SVG SMIL + CSS animation control
// ==============================================================================

(function () {
  'use strict';

  const reducedMotionQuery = window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : { matches: false, addEventListener: null };

  const TRANSPARENT_PLACEHOLDER =
    'data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%20viewBox=%220%200%201%201%22%3E%3C/svg%3E';

  function isTruthyAttr(val, fallback) {
    if (val === null || val === undefined) return fallback;
    const s = String(val).trim().toLowerCase();
    if (s === '' || s === 'true' || s === '1' || s === 'yes' || s === 'on' || s === 'autoplay') return true;
    if (s === 'false' || s === '0' || s === 'no' || s === 'off') return false;
    return fallback;
  }

  // Safely draw an <img> onto a sibling <canvas> to produce an exact freeze frame
  // (works even for cross-origin images visually because we never call toDataURL/getImageData).
  function captureFreezeFrame(img, canvas) {
    if (!img || !canvas || !img.complete || img.naturalWidth === 0 || img.naturalHeight === 0) {
      return false;
    }
    try {
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return false;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return true;
    } catch (e) {
      return false;
    }
  }

  // ============================================================================
  // 1. MP4 / WebM Autoplay & Alpha Support (with & without `controls`)
  // ============================================================================
  const managedVideos = new Set();

  function setupVideoElement(video) {
    if (video.dataset.animVideoInit === 'true') return;
    video.dataset.animVideoInit = 'true';

    // Handle raw un-processed attributes (e.g. from dynamic DOM / Vault decryption)
    if (video.hasAttribute('autoplay') && !video.hasAttribute('data-autoplay')) {
      const raw = video.getAttribute('autoplay');
      video.setAttribute('data-autoplay', isTruthyAttr(raw, true) ? 'true' : 'false');
      video.removeAttribute('autoplay');
    }
    if (video.hasAttribute('alpha') && !video.hasAttribute('data-alpha')) {
      const raw = video.getAttribute('alpha');
      video.setAttribute('data-alpha', isTruthyAttr(raw, true) ? 'true' : 'false');
      video.removeAttribute('alpha');
    }

    const autoplay = isTruthyAttr(video.getAttribute('data-autoplay'), false);
    const alpha = isTruthyAttr(video.getAttribute('data-alpha'), true);
    const hasCustomPlayer = video.classList.contains('md3-custom-player') ||
      (video.parentElement && video.parentElement.classList.contains('md3-media-player'));

    // Ensure wrapper exists when alpha=false or autoplay=true without full custom player controls
    let wrapper = video.closest('.md3-media-player');
    if (!wrapper && !hasCustomPlayer && (autoplay || !alpha)) {
      wrapper = document.createElement('div');
      wrapper.className = 'md3-media-player md3-media-video is-ambient-autoplay';
      wrapper.setAttribute('data-alpha', alpha ? 'true' : 'false');
      if (!alpha) wrapper.classList.add('has-alpha-checkerboard');
      video.parentNode.insertBefore(wrapper, video);
      wrapper.appendChild(video);

      // Subtle format badge
      const format = video.dataset.videoFormat ||
        (/\.webm(?:[?#]|$)/i.test(video.currentSrc || video.getAttribute('src') || '') ? 'webm' : 'mp4');
      const badge = document.createElement('span');
      badge.className = 'ambient-video-badge';
      badge.setAttribute('aria-hidden', 'true');
      badge.textContent = format.toUpperCase();
      wrapper.appendChild(badge);

      // Compact accessible controls (WCAG 2.2.2 pause/stop + mute + alpha toggle)
      const ctrlBar = document.createElement('div');
      ctrlBar.className = 'ambient-video-controls';

      const playBtn = document.createElement('button');
      playBtn.type = 'button';
      playBtn.className = 'ambient-ctrl-btn btn-ambient-play';
      playBtn.title = '播放';
      playBtn.setAttribute('aria-label', '播放视频');
      playBtn.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true">play_arrow</span>';

      const muteBtn = document.createElement('button');
      muteBtn.type = 'button';
      muteBtn.className = 'ambient-ctrl-btn btn-ambient-mute';
      const syncMuteUI = () => {
        const isMuted = video.muted || video.volume === 0;
        muteBtn.innerHTML = `<span class="material-symbols-outlined" aria-hidden="true">${isMuted ? 'volume_off' : 'volume_up'}</span>`;
        muteBtn.title = isMuted ? '取消静音' : '静音';
        muteBtn.setAttribute('aria-label', isMuted ? '取消静音' : '静音');
      };
      muteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        video.muted = !video.muted;
        syncMuteUI();
      });
      video.addEventListener('volumechange', syncMuteUI);

      const alphaBtn = document.createElement('button');
      alphaBtn.type = 'button';
      alphaBtn.className = `ambient-ctrl-btn btn-ambient-alpha${alpha ? '' : ' is-active'}`;
      alphaBtn.title = alpha ? '显示透明棋盘格' : '恢复透明背景';
      alphaBtn.setAttribute('aria-label', alpha ? '显示透明通道棋盘格' : '恢复透明背景');
      alphaBtn.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true">grid_on</span>';
      alphaBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const currentlyChecker = wrapper.classList.toggle('has-alpha-checkerboard');
        wrapper.setAttribute('data-alpha', currentlyChecker ? 'false' : 'true');
        video.setAttribute('data-alpha', currentlyChecker ? 'false' : 'true');
        alphaBtn.classList.toggle('is-active', currentlyChecker);
        alphaBtn.title = currentlyChecker ? '恢复透明背景' : '显示透明棋盘格';
        alphaBtn.setAttribute('aria-label', currentlyChecker ? '恢复透明背景' : '显示透明通道棋盘格');
      });

      const syncPlayUI = () => {
        const playing = !video.paused && !video.ended;
        playBtn.innerHTML = `<span class="material-symbols-outlined" aria-hidden="true">${playing ? 'pause' : 'play_arrow'}</span>`;
        playBtn.title = playing ? '暂停' : '播放';
        playBtn.setAttribute('aria-label', playing ? '暂停视频' : '播放视频');
        wrapper.classList.toggle('is-playing', playing);
      };

      playBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (video.paused) {
          video._userPaused = false;
          video.play().catch(() => {});
        } else {
          video._userPaused = true;
          video.pause();
        }
      });

      video.addEventListener('click', () => {
        if (video.paused) {
          video._userPaused = false;
          video.play().catch(() => {});
        } else {
          video._userPaused = true;
          video.pause();
        }
      });

      video.addEventListener('play', syncPlayUI);
      video.addEventListener('pause', syncPlayUI);
      video.addEventListener('ended', syncPlayUI);

      ctrlBar.appendChild(playBtn);
      ctrlBar.appendChild(muteBtn);
      ctrlBar.appendChild(alphaBtn);
      wrapper.appendChild(ctrlBar);

      if (autoplay) {
        video.muted = true;
        video.defaultMuted = true;
      }
      syncMuteUI();
      syncPlayUI();
    } else if (wrapper) {
      wrapper.setAttribute('data-alpha', alpha ? 'true' : 'false');
      wrapper.classList.toggle('has-alpha-checkerboard', !alpha);
    }

    if (!alpha) {
      video.classList.add('has-alpha-checkerboard');
    }

    // Track user-initiated pause on custom player videos so scrolling won't override them
    if (wrapper) {
      const customPlayBtn = wrapper.querySelector('.play-btn');
      if (customPlayBtn) {
        customPlayBtn.addEventListener('click', () => {
          video._userPaused = !video.paused;
        }, true);
      }
      if (hasCustomPlayer) {
        video.addEventListener('click', () => {
          video._userPaused = !video.paused;
        }, true);
      }
    }

    if (!autoplay) {
      // Strictly ensure non-autoplay videos never play on their own
      video.removeAttribute('autoplay');
      return;
    }

    // Enforce muted & playsInline when autoplay=true so browsers allow scroll-triggered playback
    video.muted = true;
    video.defaultMuted = true;
    video.setAttribute('muted', '');
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.removeAttribute('autoplay');
    video._userPaused = false;
    video._inViewport = false;
    video._hasAutoStarted = false;

    const target = wrapper || video;
    const state = { video, target };
    managedVideos.add(state);

    const tryPlay = () => {
      if (reducedMotionQuery.matches || document.hidden || video._userPaused) return;
      if (video.preload === 'none' && !video._hasAutoStarted) {
        video.preload = 'metadata';
      }
      video._hasAutoStarted = true;
      video.muted = true;
      const p = video.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          // Browser policy blocked autoplay — user can click play manually
        });
      }
    };

    if ('IntersectionObserver' in window) {
      const obs = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            video._inViewport = entry.isIntersecting;
            if (entry.isIntersecting) {
              tryPlay();
            } else if (!video.paused) {
              // Pause automatically when scrolled out of view without marking _userPaused
              video.pause();
            }
          });
        },
        { threshold: 0.25 }
      );
      obs.observe(target);
      state.observer = obs;
    } else if (!reducedMotionQuery.matches) {
      tryPlay();
    }
  }

  // ============================================================================
  // 2. Animated WebP / AVIF Media (.md3-anim-media)
  // ============================================================================
  const managedAnimMedia = new Set();

  function setupAnimMedia(container) {
    if (container.dataset.animMediaInit === 'true') return;
    container.dataset.animMediaInit = 'true';

    const img = container.querySelector('img.anim-media-img');
    const canvas = container.querySelector('canvas.anim-freeze-canvas');
    const toggleBtn = container.querySelector('.btn-anim-toggle');
    const replayBtn = container.querySelector('.btn-anim-replay');
    const alphaBtn = container.querySelector('.btn-anim-alpha');
    if (!img) return;

    const realSrc = container.dataset.src || img.dataset.src || '';
    if (!realSrc || /\.gif(?:[?#]|$)/i.test(realSrc)) return;

    const posterSrc = container.dataset.poster || '';
    const autoplay = isTruthyAttr(container.dataset.autoplay, true);
    let hasLoadedReal = false;
    let isPlaying = false;
    let userPaused = !autoplay;
    let inViewport = false;
    let hasFirstFrameFrozen = false;

    const updateToggleUI = () => {
      container.classList.toggle('is-paused', !isPlaying);
      if (toggleBtn) {
        const icon = toggleBtn.querySelector('.material-symbols-outlined');
        if (icon) icon.textContent = isPlaying ? 'pause' : 'play_arrow';
        const label = isPlaying ? '暂停动画' : '播放动画';
        toggleBtn.title = label;
        toggleBtn.setAttribute('aria-label', label);
      }
    };

    const freezeCurrentFrame = () => {
      if (hasLoadedReal && canvas && captureFreezeFrame(img, canvas)) {
        container.classList.add('is-frozen');
        hasFirstFrameFrozen = true;
      }
    };

    const play = (forceRestart = false) => {
      if (!realSrc) return;

      if (!hasLoadedReal) {
        hasLoadedReal = true;
        img.onload = () => {
          // If reduced motion / user paused before load finished, immediately capture frame 0 and freeze!
          if (!isPlaying && canvas && captureFreezeFrame(img, canvas)) {
            container.classList.add('is-frozen');
            hasFirstFrameFrozen = true;
          }
        };
        img.src = realSrc;
      } else if (forceRestart) {
        container.classList.remove('is-frozen');
        const nextSrc = realSrc;
        img.src = TRANSPARENT_PLACEHOLDER;
        requestAnimationFrame(() => {
          img.src = nextSrc;
        });
      } else {
        container.classList.remove('is-frozen');
      }

      isPlaying = true;
      updateToggleUI();
    };

    const pause = (isUserAction = false) => {
      if (isUserAction) userPaused = true;
      isPlaying = false;
      freezeCurrentFrame();
      updateToggleUI();
    };

    // Controls wiring
    if (toggleBtn) {
      toggleBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (isPlaying) {
          pause(true);
        } else {
          userPaused = false;
          play(false);
        }
      });
    }

    if (replayBtn) {
      replayBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        userPaused = false;
        play(true);
      });
    }

    if (alphaBtn) {
      alphaBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const checkerOn = container.classList.toggle('has-alpha-checkerboard');
        container.setAttribute('data-alpha', checkerOn ? 'false' : 'true');
        alphaBtn.classList.toggle('is-active', checkerOn);
        alphaBtn.title = checkerOn ? '切换为透明背景' : '显示透明棋盘格';
        alphaBtn.setAttribute('aria-label', checkerOn ? '隐藏透明通道棋盘格' : '显示透明通道棋盘格');
      });
    }

    // Lightbox click integration (clicking image opens full live view preserving checkerboard)
    img.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!hasLoadedReal) {
        img.src = realSrc;
        hasLoadedReal = true;
      }
      if (typeof window.openLightboxWithElement === 'function') {
        const tempImg = img.cloneNode(true);
        tempImg.src = realSrc;
        if (container.classList.contains('has-alpha-checkerboard')) {
          tempImg.setAttribute('data-alpha', 'false');
          tempImg.classList.add('has-alpha-checkerboard');
        }
        window.openLightboxWithElement(tempImg);
      }
    });

    const state = {
      container,
      pauseIfPlaying: () => {
        if (isPlaying) pause(false);
      },
      resumeIfEligible: () => {
        if (inViewport && autoplay && !userPaused && !reducedMotionQuery.matches && !document.hidden) {
          play(false);
        }
      }
    };
    managedAnimMedia.add(state);

    // IntersectionObserver: start loading & playing only when scrolled into view
    if ('IntersectionObserver' in window) {
      const obs = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            inViewport = entry.isIntersecting;
            if (entry.isIntersecting) {
              if (autoplay && !userPaused && !reducedMotionQuery.matches && !document.hidden) {
                play(false);
              } else if (!hasLoadedReal && !posterSrc) {
                // Pre-load once to display frame 0 frozen when autoplay=false or reduced-motion
                hasLoadedReal = true;
                img.onload = () => {
                  if (!isPlaying && canvas && captureFreezeFrame(img, canvas)) {
                    container.classList.add('is-frozen');
                    hasFirstFrameFrozen = true;
                  }
                };
                img.src = realSrc;
              }
            } else {
              if (isPlaying) {
                pause(false);
              }
            }
          });
        },
        { threshold: 0.15 }
      );
      obs.observe(container);
      state.observer = obs;
    } else if (autoplay && !reducedMotionQuery.matches) {
      play(false);
    }

    updateToggleUI();
  }

  // ============================================================================
  // 3. Animated WebP & SVG Stickers (.inline-sticker) — Near-Viewport Autoplay
  // ============================================================================
  const managedStickers = new Set();

  function setupSticker(el) {
    if (el.dataset.stickerInit === 'true') return;
    el.dataset.stickerInit = 'true';

    const format = (el.dataset.stickerFormat || 'webp').toLowerCase();
    const autoplay = isTruthyAttr(el.dataset.autoplay, true);
    const img = el.querySelector('img.inline-sticker-img');
    const svg = el.querySelector('svg');
    const realSrc = el.dataset.src || (img ? img.dataset.src : '') || '';

    let isPlaying = false;
    let userPaused = !autoplay;
    let hasLoaded = !!svg;
    let inZone = false;

    const setSvgPaused = (paused) => {
      if (!svg) return;
      try {
        if (paused) {
          if (typeof svg.pauseAnimations === 'function') svg.pauseAnimations();
        } else {
          if (typeof svg.unpauseAnimations === 'function') svg.unpauseAnimations();
        }
      } catch (e) {}
    };

    // Immediately pause inline SVG sticker until user nears viewport
    if (svg) {
      setSvgPaused(true);
      el.classList.add('is-paused');
      el.setAttribute('data-play-state', 'paused');
    }

    const startSticker = (isUserAction = false) => {
      if (isUserAction) {
        userPaused = false;
        el.classList.add('is-user-playing');
      }
      if (svg) {
        if (!hasLoaded) hasLoaded = true;
        try {
          if (typeof svg.setCurrentTime === 'function' && !isPlaying && !el.dataset.svgStartedOnce) {
            svg.setCurrentTime(0);
            el.dataset.svgStartedOnce = '1';
          }
        } catch (e) {}
        setSvgPaused(false);
      } else if (img && realSrc && !hasLoaded) {
        hasLoaded = true;
        img.src = realSrc;
      } else if (img && realSrc && el.dataset.stickerFrozen === 'true') {
        delete el.dataset.stickerFrozen;
        img.style.opacity = '';
        const cv = el.querySelector('.sticker-freeze-canvas');
        if (cv) cv.remove();
      }
      isPlaying = true;
      el.classList.remove('is-paused');
      el.setAttribute('data-play-state', 'playing');
    };

    const pauseSticker = (isUserAction = false) => {
      if (isUserAction) {
        userPaused = true;
        el.classList.remove('is-user-playing');
      }
      if (svg) {
        setSvgPaused(true);
      } else if (img && hasLoaded && img.complete && img.naturalWidth > 0 && el.dataset.stickerFrozen !== 'true') {
        const cv = document.createElement('canvas');
        cv.className = 'sticker-freeze-canvas';
        cv.setAttribute('aria-hidden', 'true');
        cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;pointer-events:none;';
        if (captureFreezeFrame(img, cv)) {
          if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
          el.appendChild(cv);
          img.style.opacity = '0';
          el.dataset.stickerFrozen = 'true';
        }
      }
      isPlaying = false;
      el.classList.add('is-paused');
      el.setAttribute('data-play-state', 'paused');
    };

    // Click toggle when autoplay=false (or keyboard accessible if interactive)
    if (!autoplay) {
      el.setAttribute('tabindex', '0');
      el.setAttribute('role', 'button');
      const toggle = (e) => {
        if (el.closest('a')) return;
        e.preventDefault();
        if (isPlaying) pauseSticker(true);
        else startSticker(true);
      };
      el.addEventListener('click', toggle);
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') toggle(e);
      });
    }

    const state = {
      el,
      pauseIfPlaying: () => {
        if (isPlaying) pauseSticker(false);
      },
      resumeIfEligible: () => {
        if (inZone && autoplay && !userPaused && !reducedMotionQuery.matches && !document.hidden) {
          startSticker(false);
        }
      }
    };
    managedStickers.add(state);

    // Near-viewport autoplay ("用户快滚到的时候自动播放") with generous positive rootMargin
    if ('IntersectionObserver' in window) {
      const obs = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            inZone = entry.isIntersecting;
            if (entry.isIntersecting) {
              if (autoplay && !userPaused && !reducedMotionQuery.matches && !document.hidden) {
                startSticker(false);
              } else if (img && realSrc && !hasLoaded) {
                // Show static frame 0 for reduced-motion / manual sticker
                hasLoaded = true;
                img.addEventListener('load', () => {
                  if (!isPlaying) pauseSticker(false);
                }, { once: true });
                img.src = realSrc;
              }
            } else {
              if (isPlaying) pauseSticker(false);
            }
          });
        },
        { rootMargin: '240px 0px', threshold: 0.01 }
      );
      obs.observe(el);
      state.observer = obs;
    } else if (autoplay && !reducedMotionQuery.matches) {
      startSticker(false);
    }
  }

  // Global lifecycle listeners: pause off-focus animations, respect reduced motion changes
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      managedVideos.forEach((s) => {
        if (!s.video.paused) s.video.pause();
      });
      managedAnimMedia.forEach((s) => s.pauseIfPlaying());
      managedStickers.forEach((s) => s.pauseIfPlaying());
    } else {
      managedVideos.forEach((s) => {
        if (s.video._inViewport && !s.video._userPaused && !reducedMotionQuery.matches) {
          s.video.play().catch(() => {});
        }
      });
      managedAnimMedia.forEach((s) => s.resumeIfEligible());
      managedStickers.forEach((s) => s.resumeIfEligible());
    }
  });

  if (typeof reducedMotionQuery.addEventListener === 'function') {
    reducedMotionQuery.addEventListener('change', (e) => {
      if (e.matches) {
        managedVideos.forEach((s) => s.video.pause());
        managedAnimMedia.forEach((s) => s.pauseIfPlaying());
        managedStickers.forEach((s) => s.pauseIfPlaying());
      } else {
        managedVideos.forEach((s) => {
          if (s.video._inViewport && !s.video._userPaused) {
            s.video.play().catch(() => {});
          }
        });
        managedAnimMedia.forEach((s) => s.resumeIfEligible());
        managedStickers.forEach((s) => s.resumeIfEligible());
      }
    });
  }

  function initAnimatedMedia(root) {
    const scope = root || document;
    scope.querySelectorAll('.article-content video, video[data-autoplay], video[data-alpha]').forEach(setupVideoElement);
    scope.querySelectorAll('.md3-anim-media[data-anim-media="true"]').forEach(setupAnimMedia);
    scope.querySelectorAll('.inline-sticker[data-sticker="true"]').forEach(setupSticker);
  }

  window.initAnimatedMedia = initAnimatedMedia;

  // Run after media-player.js has wrapped <video controls>
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      requestAnimationFrame(() => initAnimatedMedia(document));
    });
  } else {
    requestAnimationFrame(() => initAnimatedMedia(document));
  }
})();
