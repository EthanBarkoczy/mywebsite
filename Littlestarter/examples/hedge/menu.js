/* Standalone concept menu. Keep this breakpoint paired with hedge.css.
 * HTML provides all links by default; JS enhances the small-screen menu.
 * Use aria-expanded for button state and hidden to keep collapsed links
 * out of keyboard navigation as well as out of sight. */
const menu = document.querySelector('.menu');
const nav = document.querySelector('#navigation');
const compact = window.matchMedia('(max-width: 810px)');
function set(open) {
  menu.hidden = !compact.matches;
  menu.setAttribute('aria-expanded', String(open && compact.matches));
  nav.hidden = compact.matches && !open;
}
menu.addEventListener('click', () => set(menu.getAttribute('aria-expanded') !== 'true'));
// Escape closes the menu and returns focus to the button that opened it.
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
    set(false);
    menu.focus();
  }
});
// Cross-page navigation loads a new document. For a same-page # link, focus
// the destination without preventing the browser’s normal anchor scroll.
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
// A breakpoint change can hide the focused control; move focus to a visible one.
compact.addEventListener('change', () => {
  const onMenu = document.activeElement === menu;
  const onNav = nav.contains(document.activeElement);
  set(false);
  if (compact.matches && onNav) menu.focus();
  if (!compact.matches && onMenu) nav.querySelector('a').focus();
});
set(false);
