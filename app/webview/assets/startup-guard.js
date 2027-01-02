(() => {
  const errors = [];
  const record = (value) => {
    const message = value instanceof Error ? value.message : String(value ?? 'Unknown startup error');
    errors.push(message.slice(0, 240));
    console.error('[Zodex startup]', message, value);
  };
  window.addEventListener('error', (event) => {
    if (event.target === window || !event.target) {
      const location = event.filename ? ' at ' + event.filename + ':' + event.lineno + ':' + event.colno : '';
      record(String(event.error ?? event.message) + location);
    } else if (event.target instanceof HTMLScriptElement) record('Failed to load script: ' + event.target.src);
  }, true);
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    record(reason instanceof Error && reason.stack ? reason.stack : reason);
  });
  window.addEventListener('securitypolicyviolation', event => record('CSP blocked ' + event.blockedURI + ' (' + event.violatedDirective + ')'));
  window.setTimeout(() => {
    const loader = document.querySelector('.startup-loader');
    if (!loader?.isConnected) return;
    loader.setAttribute('aria-hidden', 'false');
    const caption = loader.querySelector('.startup-loader__caption');
    if (!caption) return;
    caption.replaceChildren();
    const title = document.createElement('span');
    title.textContent = 'Zodex could not finish loading';
    const detail = document.createElement('small');
    detail.textContent = errors.at(-1) || 'The app window opened, but its interface did not start.';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = 'Reload Zodex';
    retry.style.cssText = 'margin-top:16px;padding:8px 16px;border:1px solid #ffffff44;border-radius:999px;background:#ffffff14;color:inherit;font:inherit;cursor:pointer';
    retry.addEventListener('click', () => location.reload());
    caption.append(title, detail, retry);
  }, 12000);
})();

// Keep the outgoing splash for a short fade after React replaces it.
// Observing the root avoids adding a minimum duration to application startup.
(() => {
  const loader = document.querySelector('#root > .startup-loader');
  const root = document.getElementById('root');
  if (!loader || !root || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const outgoing = loader.cloneNode(true);
  const observer = new MutationObserver(() => {
    if (loader.isConnected) return;
    observer.disconnect();
    clearTimeout(cleanup);
    outgoing.classList.add('zx-startup-exit');
    outgoing.setAttribute('aria-hidden', 'true');
    outgoing.inert = true;
    document.body.append(outgoing);
    outgoing.addEventListener('animationend', event => {
      if (event.target === outgoing) outgoing.remove();
    });
    setTimeout(() => outgoing.remove(), 350);
  });
  observer.observe(root, {childList:true});
  const cleanup = setTimeout(() => observer.disconnect(), 15000);
})();
