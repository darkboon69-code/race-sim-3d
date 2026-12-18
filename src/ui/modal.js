/** 簡易モーダル（alert/confirm/prompt の代替） */
let openCount = 0;

/**
 * @param {{ title?:string, body?:string|Node, text?:string, buttons?:Array<{label:string, primary?:boolean, onClick?:()=>void|boolean}> }} opts
 * text を渡すと選択可能な readonly textarea を表示する。
 * @returns {{ close:()=>void, el:HTMLElement, textarea:HTMLTextAreaElement|null }}
 */
export function showModal({ title = '', body = null, text = null, buttons = null } = {}) {
  if (typeof document === 'undefined') return { close() {}, el: null, textarea: null };
  const prevFocus = document.activeElement;
  const back = document.createElement('div');
  back.className = 'modal-back';
  const box = document.createElement('div');
  box.className = 'modal-box';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  const h = document.createElement('h3');
  h.textContent = title;
  box.appendChild(h);
  if (body != null) {
    const b = document.createElement('div');
    b.className = 'modal-body';
    if (typeof body === 'string') b.textContent = body; else b.appendChild(body);
    box.appendChild(b);
  }
  let textarea = null;
  if (text != null) {
    textarea = document.createElement('textarea');
    textarea.className = 'modal-text';
    textarea.readOnly = true;
    textarea.wrap = 'off';
    textarea.value = text;
    box.appendChild(textarea);
  }
  const bar = document.createElement('div');
  bar.className = 'modal-actions';
  const list = buttons || [{ label: '閉じる', primary: true }];
  const close = () => {
    if (!back.isConnected) return;
    document.removeEventListener('keydown', onKey, true);
    back.remove();
    openCount = Math.max(0, openCount - 1);
    try { prevFocus?.focus?.(); } catch { /* noop */ }
  };
  for (const b of list) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `btn${b.primary ? ' primary' : ''}`;
    btn.textContent = b.label;
    btn.addEventListener('click', () => { const r = b.onClick?.(); if (r !== false) close(); });
    bar.appendChild(btn);
  }
  box.appendChild(bar);
  back.appendChild(box);
  function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); close(); } }
  document.addEventListener('keydown', onKey, true);
  back.addEventListener('click', (e) => { if (e.target === back) close(); });
  document.body.appendChild(back);
  openCount += 1;
  if (textarea) { textarea.focus(); textarea.select(); } else bar.querySelector('button')?.focus();
  return { close, el: back, textarea };
}

export const isModalOpen = () => openCount > 0;
