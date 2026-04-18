// Lightweight custom tooltip system

let _tip = null;

export function initTooltips() {
  _tip = document.createElement('div');
  _tip.className = 'app-tooltip';
  _tip.style.display = 'none';
  document.body.appendChild(_tip);

  // Wire all [data-tooltip] elements (delegated — works for dynamically added elements too)
  document.addEventListener('mouseover', e => {
    const target = e.target.closest('[data-tooltip]');
    if (!target) { _tip.style.display = 'none'; return; }
    _tip.innerHTML = target.getAttribute('data-tooltip');
    _tip.style.display = 'block';
    positionTip(e);
  });
  document.addEventListener('mousemove', e => {
    if (_tip.style.display === 'none') return;
    if (!e.target.closest('[data-tooltip]')) { _tip.style.display = 'none'; return; }
    positionTip(e);
  });
  document.addEventListener('mouseout', e => {
    if (!e.target.closest('[data-tooltip]')) _tip.style.display = 'none';
  });
}

function positionTip(e) {
  const margin = 12;
  let x = e.clientX + margin;
  let y = e.clientY + margin;
  // Keep within viewport
  if (x + _tip.offsetWidth > window.innerWidth - 8) x = e.clientX - _tip.offsetWidth - margin;
  if (y + _tip.offsetHeight > window.innerHeight - 8) y = e.clientY - _tip.offsetHeight - margin;
  _tip.style.left = x + 'px';
  _tip.style.top = y + 'px';
}
