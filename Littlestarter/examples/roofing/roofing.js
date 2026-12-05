/* Standalone concept menu. Keep this breakpoint paired with roofing.css.
 * HTML provides all links by default; JS enhances the small-screen menu.
 * Use aria-expanded for button state and hidden to keep collapsed links
 * out of keyboard navigation as well as out of sight. */
'use strict';

const menu = document.getElementById('menu');
const nav = document.getElementById('site-navigation');
const compact = window.matchMedia('(max-width: 740px)');
function showMenu(open) {
  menu.hidden = !compact.matches;
  menu.setAttribute('aria-expanded', String(compact.matches && open));
  nav.hidden = compact.matches && !open;
}
menu.addEventListener('click', () => showMenu(menu.getAttribute('aria-expanded') !== 'true'));
// Escape closes the menu and returns focus to the button that opened it.
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || menu.getAttribute('aria-expanded') !== 'true') return;
  showMenu(false);
  menu.focus();
});
// A breakpoint change can hide the focused control; move focus to a visible one.
compact.addEventListener('change', () => {
  const menuFocused = document.activeElement === menu;
  const navFocused = nav.contains(document.activeElement);
  showMenu(false);
  if (compact.matches && navFocused) menu.focus();
  if (!compact.matches && menuFocused) nav.querySelector('a').focus();
});
showMenu(false);

// Only the actual demo page has this form. All other pages stop after setting
// up the menu. Form IDs in HTML and selectors here need to match.
const form = document.getElementById('estimate-form');
if (form) {
  const fields = document.getElementById('estimate-fields');
  const project = document.getElementById('project');
  const timeline = document.getElementById('timeline');
  const details = document.getElementById('details');
  const next = document.getElementById('next-info');
  const result = document.getElementById('estimate-result');
  const title = document.getElementById('result-title');
  // A link like estimate.html?service=replacement can prefill a valid option.
      // Validate against the existing choices before accepting the URL value.
  const requestedService = new URLSearchParams(location.search).get('service');
  if (requestedService && [...project.options].some(option => option.value === requestedService)) {
    project.value = requestedService;
  }
  document.getElementById('sample').addEventListener('click', () => {
    if (!project.value) project.value = 'repair';
    timeline.selectedIndex = 2;
    details.value = 'I spotted missing shingles on one side of the roof after a windstorm.';
    project.focus();
  });
  // preventDefault stops navigation/submission. textContent writes plain text;
  // never use innerHTML for text entered by a visitor.
  form.addEventListener('submit', event => {
    event.preventDefault();
    document.getElementById('result-project').textContent = project.selectedOptions[0].textContent;
    document.getElementById('result-timeline').textContent = timeline.value;
    document.getElementById('result-details').textContent = details.value.trim() || 'No notes added.';
    next.hidden = true;
    result.hidden = false;
    title.focus();
  });
  document.getElementById('edit').addEventListener('click', () => project.focus());
  fields.disabled = false;
}
