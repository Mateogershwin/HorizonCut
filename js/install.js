/* HorizonCut: installing as an app, and working offline. Only applies on a website, not when opened from a folder. */
(function (HC) {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const web = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1);
  HC.apple = apple;
  HC.installed = installed;

  if (web && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

  let offer = null; // the browser's own install prompt, where it has one
  const show = () => { $('install').hidden = !web || installed() || !(offer || apple || matchMedia('(pointer: coarse)').matches); };
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); offer = e; show(); });
  window.addEventListener('appinstalled', () => { offer = null; $('install').hidden = true; });
  $('install').onclick = async () => {
    if (offer) {
      const o = offer;
      offer = null;
      o.prompt();
      await o.userChoice;
      show();
      return;
    }
    $('install-apple').hidden = !apple;
    $('install-other').hidden = apple;
    $('install-dialog').showModal();
  };
  show();
})(globalThis.HC);
