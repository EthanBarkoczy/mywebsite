const menu = document.querySelector('.menu');
const nav = document.querySelector('#navigation');
const compact = window.matchMedia('(max-width: 810px)');
function set(open) {
  menu.hidden = !compact.matches;
  menu.setAttribute('aria-expanded', String(open && compact.matches));
  nav.hidden = compact.matches && !open;
}
menu.addEventListener('click', () => set(menu.getAttribute('aria-expanded') !== 'true'));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
    set(false);
    menu.focus();
  }
});
nav.addEventListener('click', (event) => {
  const link = event.target.closest('a');
  if (!link || !compact.matches) return;
  set(false);
  const target = link.getAttribute('href');
  const destination = target.startsWith('#') ? document.getElementById(target.slice(1)) : null;
  if (destination) {
    destination.tabIndex = -1;
    destination.focus({ preventScroll: true });
  }
});
compact.addEventListener('change', () => {
  const onMenu = document.activeElement === menu;
  const onNav = nav.contains(document.activeElement);
  set(false);
  if (compact.matches && onNav) menu.focus();
  if (!compact.matches && onMenu) nav.querySelector('a').focus();
});
set(false);
