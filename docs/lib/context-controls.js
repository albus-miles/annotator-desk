// Keep the primary action one click away. Only move focus for keyboard users.
export function connectContextControls(run) {
  const main = document.getElementById('copyContext');
  const more = document.getElementById('moreContext');
  const menu = document.getElementById('contextMenu');
  const actions = [...menu.querySelectorAll('button')];
  function toggle(open) {
    menu.hidden = !open;
    more.setAttribute('aria-expanded', String(open));
  }
  main.onclick = () => {
    toggle(false);
    run('image');
  };
  more.onclick = (event) => {
    toggle(menu.hidden);
    if (!menu.hidden && !event.detail) actions.find((action) => !action.disabled)?.focus();
  };
  for (const action of actions)
    action.addEventListener('click', () => {
      toggle(false);
      more.focus({ preventScroll: true });
      if (action.dataset.mode) run(action.dataset.mode);
    });
  document.addEventListener('pointerdown', (event) => {
    if (!menu.hidden && !menu.contains(event.target) && !more.contains(event.target)) toggle(false);
  });
  document.addEventListener('focusin', (event) => {
    if (!menu.hidden && event.target !== more && !menu.contains(event.target)) toggle(false);
  });
  document.addEventListener(
    'keydown',
    (event) => {
      if (menu.hidden) return;
      const enabled = actions.filter((action) => !action.disabled);
      const index = enabled.indexOf(event.target);
      if (event.key === 'Escape') {
        toggle(false);
        more.focus();
      } else if (event.key === 'ArrowDown') enabled[(index + 1) % enabled.length]?.focus();
      else if (event.key === 'ArrowUp') enabled[index < 1 ? enabled.length - 1 : index - 1]?.focus();
      else return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
}
