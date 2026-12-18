/** トースト表示（alert/confirm/prompt の代替） */
export function showToast(msg, kind = 'info') {
  if (typeof document === 'undefined') return;
  let root = document.getElementById('toast-root');
  if (!root) {
    root = document.createElement('div');
    root.id = 'toast-root';
    root.setAttribute('aria-live', 'polite');
    document.body.appendChild(root);
  }
  const el = document.createElement('div');
  el.className = `toast toast-${kind}`;
  el.textContent = String(msg);
  root.appendChild(el);
  while (root.children.length > 4) root.removeChild(root.firstChild);
  const life = kind === 'error' ? 6000 : 3200;
  setTimeout(() => {
    el.classList.add('is-leaving');
    setTimeout(() => el.remove(), 350);
  }, life);
  el.addEventListener('click', () => el.remove());
}
