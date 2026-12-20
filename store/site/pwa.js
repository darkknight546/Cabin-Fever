// Cabin Fever web-app glue. store/build-site.mjs adds this file to the published website; it is
// not part of web/, so the game itself doesn't depend on it.
//
// 1. Registers sw.js, which lets the game open without internet. It always fetches the newest
//    files first and only falls back to its copies when offline.
// 2. In the installed Meta Quest store app, starts VR as soon as the page is ready. Meta asks store
//    apps that use WebXR to open straight into VR with no 2D page in front, and launching the app
//    from its icon counts as the click that WebXR needs. The normal browser version is unchanged.

const params = new URLSearchParams(location.search);
const standalone = matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
const inQuestApp =
  'getDigitalGoodsService' in window ||               // Meta's documented check for its web apps
  document.referrer.startsWith('android-app://') ||   // opened by the Android app wrapper
  (params.get('source') === 'pwa' && standalone);     // started from the app's start URL

if ('serviceWorker' in navigator && window.top === window && window.isSecureContext) {
  addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Service worker not registered:', err));
  });
}

if (inQuestApp) startInVR();

function startInVR() {
  const root = document.documentElement;
  root.classList.add('quest-app');

  const style = document.createElement('style');
  style.textContent = `
    html.quest-app #desktop { display: none; }
    html.quest-app:not(.show-menu) body:not(.playing) #menu > * { visibility: hidden; }
    html.quest-app:not(.show-menu) body:not(.playing) #menu::after {
      content: 'Lighting the campfire...';
      position: absolute; inset: 0; display: grid; place-items: center;
      font: 400 28px 'Special Elite', Georgia, serif; color: #e9e4d8;
    }`;
  document.head.append(style);

  const inVR = () => document.body.classList.contains('in-vr');
  const showMenu = () => root.classList.add('show-menu');
  const started = performance.now();

  // Wait for the game to be ready to enter VR, then enter. Prefer the game's own hook if it has one,
  // otherwise press its Enter VR button. If VR hasn't started a few seconds later (for example the
  // headset refused), show the normal menu so the player can press Enter VR themselves.
  const timer = setInterval(() => {
    const hook = window.cabinFever?.enterVR;
    const button = document.getElementById('enter-vr');
    let go = null;
    if (typeof hook === 'function') go = () => hook();
    else if (button && !button.disabled) go = () => button.click();

    if (go) {
      clearInterval(timer);
      try { go(); } catch (err) { console.warn('Could not start VR:', err); }
      setTimeout(() => { if (!inVR()) showMenu(); }, 8000);
    } else if (performance.now() - started > 20000) {
      clearInterval(timer);
      showMenu();
    }
  }, 100);

  // After the player leaves VR, the menu is the way back in.
  let wasInVR = false;
  new MutationObserver(() => {
    if (inVR()) wasInVR = true;
    else if (wasInVR) showMenu();
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
}
