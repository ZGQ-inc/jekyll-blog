/**
 * MD3 Bottom-Docked Floating PWA Install Window Controller
 * Detects Chromium/Blink >= 158 & declarative HTML <install> element support,
 * falls back gracefully with Toast notifications & targeted manual guides.
 */
(function () {
  'use strict';

  const STORAGE_KEYS = {
    neverRemind: 'zgq_pwa_install_dismissed',
    sessionDismissed: 'zgq_pwa_install_session_dismissed'
  };

  const MIN_CHROMIUM_VERSION = 158;

  let supportsDisplayTransitionCache;
  function canTransitionDisplay() {
    if (supportsDisplayTransitionCache !== undefined) return supportsDisplayTransitionCache;
    if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
      return false;
    }
    const probe = document.createElement('div');
    probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
    document.body.appendChild(probe);
    getComputedStyle(probe).display;
    probe.style.display = 'none';
    supportsDisplayTransitionCache = getComputedStyle(probe).display === 'block';
    probe.remove();
    return supportsDisplayTransitionCache;
  }

  /**
   * Detects the active browser family and Chromium/Blink major version.
   * Ensures Chromium/Blink >= 158 is verified accurately across Chrome, Edge,
   * Samsung Internet, and other Blink-based browsers, while rejecting iOS WebKit
   * wrappers (CriOS/EdgiOS/FxiOS) and Gecko (Firefox).
   */
  function detectBrowserEnvironment() {
    const ua = navigator.userAgent || '';
    const brands = Array.isArray(navigator.userAgentData?.brands) ? navigator.userAgentData.brands : [];

    // 1. Determine Browser Family (for highlighting Chrome / Firefox / Edge / Samsung guides)
    let browserKey = 'other';
    let browserLabel = '当前浏览器';

    const hasBrand = (pattern) => brands.some((b) => b && typeof b.brand === 'string' && pattern.test(b.brand));

    if (/SamsungBrowser\//i.test(ua) || hasBrand(/Samsung Internet/i)) {
      browserKey = 'samsung';
      browserLabel = '三星浏览器';
    } else if (/EdgA?\/|EdgiOS\//i.test(ua) || hasBrand(/Microsoft Edge/i)) {
      browserKey = 'edge';
      browserLabel = 'Edge';
    } else if (/Firefox\/|FxiOS\//i.test(ua)) {
      browserKey = 'firefox';
      browserLabel = 'Firefox';
    } else if (/CriOS\//i.test(ua) || (/Chrome\//i.test(ua) && !/OPR\/|Opera\//i.test(ua)) || hasBrand(/Google Chrome/i)) {
      browserKey = 'chrome';
      browserLabel = 'Chrome';
    } else if (/Safari\//i.test(ua) && !/Chrome\/|Chromium\//i.test(ua)) {
      browserKey = 'other';
      browserLabel = 'Safari';
    }

    // 2. Determine Chromium/Blink Engine Major Version
    let chromiumVersion = null;
    const isNonBlinkEngine =
      /Firefox\/|FxiOS\/|CriOS\/|EdgiOS\//i.test(ua) ||
      (/Safari\//i.test(ua) && !/Chrome\/|Chromium\//i.test(ua));

    if (!isNonBlinkEngine) {
      // Check UA token first (reflects reduced UA Chrome/<major>.0.0.0 and Samsung's Chrome/<major>)
      const uaChromiumMatch = ua.match(/(?:Chrome|Chromium)\/(\d+)/i);
      if (uaChromiumMatch) {
        chromiumVersion = parseInt(uaChromiumMatch[1], 10);
      } else if (brands.length > 0) {
        // Fallback to UA-CH Chromium brand version if UA token was omitted
        const chromiumBrand =
          brands.find((b) => b && /^Chromium$/i.test(b.brand)) ||
          brands.find((b) => b && /(Google Chrome|Microsoft Edge)/i.test(b.brand));
        if (chromiumBrand && chromiumBrand.version) {
          const parsed = parseInt(chromiumBrand.version, 10);
          if (!Number.isNaN(parsed)) chromiumVersion = parsed;
        }
      }
    }

    const isChromium158Plus = chromiumVersion !== null && !Number.isNaN(chromiumVersion) && chromiumVersion >= MIN_CHROMIUM_VERSION;
    const hasHtmlInstallElement = 'HTMLInstallElement' in window;
    const hasNavigatorInstall = typeof navigator.install === 'function';

    const isStandalone =
      (window.matchMedia && window.matchMedia('(display-mode: browser)').matches === false) ||
      window.navigator.standalone === true;

    return {
      browserKey,
      browserLabel,
      chromiumVersion,
      isChromium158Plus,
      hasHtmlInstallElement,
      hasNavigatorInstall,
      isStandalone
    };
  }

  function showBlogToast(msg) {
    if (typeof window.showToast === 'function') {
      window.showToast(msg);
    } else {
      console.info('[PWA Install]', msg);
    }
  }

  function initPwaInstallDock() {
    const dock = document.getElementById('pwaInstallDock');
    if (!dock) return;

    const kernelBadge = document.getElementById('pwaKernelBadge');
    const kernelBadgeText = document.getElementById('pwaKernelBadgeText');
    const dockDesc = document.getElementById('pwaInstallDockDesc');
    const nativeInstallHost = document.getElementById('pwaNativeInstallHost');
    const installElement = document.getElementById('pwaInstallElement');
    const manualFallbackBtn = document.getElementById('pwaManualFallbackBtn');
    const actionNote = document.getElementById('pwaActionNote');
    const guideDetails = document.getElementById('pwaGuideDetails');
    const dontRemindCheckbox = document.getElementById('pwaDontRemindCheckbox');
    const confirmBtn = document.getElementById('pwaInstallConfirmBtn');

    const env = detectBrowserEnvironment();

    // Update UI indicators based on detected engine & version
    if (kernelBadge && kernelBadgeText) {
      kernelBadge.classList.remove('is-supported', 'is-unsupported');
      if (env.isChromium158Plus) {
        kernelBadge.classList.add('is-supported');
        kernelBadgeText.textContent = `${env.browserLabel} (Blink ${env.chromiumVersion}) · 支持一键安装`;
      } else if (env.chromiumVersion !== null) {
        kernelBadge.classList.add('is-unsupported');
        kernelBadgeText.textContent = `${env.browserLabel} (Blink ${env.chromiumVersion}) · 需 ≥ 158`;
      } else {
        kernelBadge.classList.add('is-unsupported');
        kernelBadgeText.textContent = `${env.browserLabel} · 请手动安装`;
      }
    }

    // Highlight matching browser guide card if it is Chrome / Firefox / Edge / Samsung
    if (guideDetails) {
      const cards = guideDetails.querySelectorAll('.pwa-browser-card');
      cards.forEach((card) => {
        card.classList.toggle('is-current-browser', card.dataset.browser === env.browserKey);
      });
      // Expand manual installation guide automatically when kernel < Chromium/Blink 158
      guideDetails.open = !env.isChromium158Plus;
    }

    // Determine whether genuine declarative HTML <install> should be active
    const useDeclarativeInstall = env.isChromium158Plus && env.hasHtmlInstallElement;

    if (useDeclarativeInstall) {
      if (nativeInstallHost) {
        nativeInstallHost.hidden = false;
        nativeInstallHost.classList.add('is-native-active');
      }
      if (manualFallbackBtn) manualFallbackBtn.hidden = true;
      if (actionNote) {
        actionNote.textContent = '已检测到 Chromium 158+ 内核，支持声明式一键安装';
      }
      if (dockDesc) {
        dockDesc.innerHTML =
          '当前浏览器已支持 <strong>Chrome / Edge 158+</strong> 原生声明式安装，点击下方按钮即可一键安装 PWA 应用；也可随时展开查看其余浏览器安装路径。';
      }
    } else {
      // Hide declarative <install> via its host wrapper (since UA forces display on <install> itself)
      // and surface the styled MD3 button so unsupported clicks reliably invoke Toast + guidance.
      if (nativeInstallHost) {
        nativeInstallHost.classList.remove('is-native-active');
        nativeInstallHost.hidden = true;
      }
      if (manualFallbackBtn) {
        manualFallbackBtn.hidden = false;
        manualFallbackBtn.classList.toggle('is-dimmed', !env.isChromium158Plus);
      }
      if (actionNote) {
        actionNote.textContent = env.isChromium158Plus
          ? '将尝试调用 Web Install 接口，若不支持可按下方指引安装'
          : '仅 Chromium/Blink 158+ 支持一键安装，当前请使用手动引导';
      }
    }

    // Dock Height Sync for Toast clearance
    let resizeObserver = null;
    const syncDockHeight = () => {
      if (dock.hidden) return;
      document.documentElement.style.setProperty('--pwa-dock-height', `${dock.offsetHeight}px`);
    };

    const showDock = () => {
      if (env.isStandalone) return;
      dock.removeAttribute('data-closing');
      dock.hidden = false;
      document.body.classList.add('pwa-dock-visible');
      requestAnimationFrame(syncDockHeight);

      if (!resizeObserver && typeof ResizeObserver === 'function') {
        resizeObserver = new ResizeObserver(syncDockHeight);
        resizeObserver.observe(dock);
      }
    };

    const hideDock = async () => {
      document.body.classList.remove('pwa-dock-visible');
      document.documentElement.style.removeProperty('--pwa-dock-height');

      if (canTransitionDisplay()) {
        dock.hidden = true;
      } else {
        dock.setAttribute('data-closing', '');
      }

      if (typeof dock.getAnimations === 'function') {
        const animations = dock.getAnimations();
        if (animations.length > 0) {
          await Promise.race([
            Promise.allSettled(animations.map((a) => a.finished)),
            new Promise((resolve) => setTimeout(resolve, 600))
          ]);
        }
      }

      if (dock.hasAttribute('data-closing')) {
        dock.removeAttribute('data-closing');
        dock.hidden = true;
      }
    };

    // Listen to declarative <install> events (Chrome/Edge 158+)
    if (installElement && env.hasHtmlInstallElement) {
      installElement.addEventListener('installresult', (event) => {
        const res = event?.result;
        if (res === 'success') {
          showBlogToast('PWA 应用安装成功！');
          try {
            localStorage.setItem(STORAGE_KEYS.neverRemind, '1');
          } catch (e) {}
          hideDock();
        } else if (res === 'invalid-data') {
          showBlogToast('安装失败，当前浏览器不支持');
          if (guideDetails) guideDetails.open = true;
        } else if (res === 'aborted') {
          showBlogToast('安装未完成，若浏览器不支持请手动安装');
          if (guideDetails) guideDetails.open = true;
        }
      });

      installElement.addEventListener('click', () => {
        if (installElement.isValid === false) {
          showBlogToast('安装失败，当前浏览器不支持或环境受限');
          if (guideDetails) guideDetails.open = true;
        }
      });

      installElement.addEventListener('validationstatuschange', () => {
        if (actionNote && installElement.isValid === false && installElement.invalidReason) {
          if (installElement.invalidReason !== 'recently_attached' && installElement.invalidReason !== 'intersection_changed') {
            actionNote.textContent = `安装按钮当前受限 (${installElement.invalidReason})，可参考下方指引手动安装`;
          }
        } else if (actionNote && installElement.isValid) {
          actionNote.textContent = '已检测到 Chromium 158+ 内核，支持声明式一键安装';
        }
      });
    }

    // Handle fallback / non-158 install button clicks
    const handleFallbackInstallClick = async () => {
      if (!env.isChromium158Plus) {
        showBlogToast('浏览器内核不支持，请手动安装');
        if (guideDetails) guideDetails.open = true;
        return;
      }

      // Chromium/Blink >= 158, but HTML <install> element unavailable -> try imperative navigator.install()
      if (env.hasNavigatorInstall) {
        try {
          await navigator.install();
          showBlogToast('PWA 应用安装成功！');
          try {
            localStorage.setItem(STORAGE_KEYS.neverRemind, '1');
          } catch (e) {}
          hideDock();
        } catch (err) {
          showBlogToast('安装失败，当前浏览器不支持');
          if (guideDetails) guideDetails.open = true;
        }
      } else {
        showBlogToast('安装失败，当前浏览器不支持');
        if (guideDetails) guideDetails.open = true;
      }
    };

    if (manualFallbackBtn) {
      manualFallbackBtn.addEventListener('click', handleFallbackInstallClick);
    }

    const inlineFallbackBtn = document.getElementById('pwaInlineFallbackBtn');
    if (inlineFallbackBtn && !useDeclarativeInstall) {
      inlineFallbackBtn.addEventListener('click', handleFallbackInstallClick);
    }

    // "确定" button & "不再提示" checkbox handling
    if (confirmBtn) {
      confirmBtn.addEventListener('click', () => {
        try {
          if (dontRemindCheckbox && dontRemindCheckbox.checked) {
            localStorage.setItem(STORAGE_KEYS.neverRemind, '1');
          } else {
            sessionStorage.setItem(STORAGE_KEYS.sessionDismissed, '1');
          }
        } catch (e) {}
        hideDock();
      });
    }

    // Hide automatically if browser installs PWA via address bar or native menu
    window.addEventListener('appinstalled', () => {
      try {
        localStorage.setItem(STORAGE_KEYS.neverRemind, '1');
      } catch (e) {}
      hideDock();
    });

    // Expose programmatic helper API
    window.pwaInstallManager = {
      detect: detectBrowserEnvironment,
      show: showDock,
      hide: hideDock,
      resetDismiss: () => {
        try {
          localStorage.removeItem(STORAGE_KEYS.neverRemind);
          sessionStorage.removeItem(STORAGE_KEYS.sessionDismissed);
        } catch (e) {}
      }
    };

    // Auto-show logic (non-blocking after initial page render)
    if (env.isStandalone) return;

    let isNeverRemind = false;
    let isSessionDismissed = false;
    try {
      isNeverRemind = localStorage.getItem(STORAGE_KEYS.neverRemind) === '1';
      isSessionDismissed = sessionStorage.getItem(STORAGE_KEYS.sessionDismissed) === '1';
    } catch (e) {}

    if (!isNeverRemind && !isSessionDismissed) {
      setTimeout(showDock, 850);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initPwaInstallDock);
  } else {
    initPwaInstallDock();
  }
})();
