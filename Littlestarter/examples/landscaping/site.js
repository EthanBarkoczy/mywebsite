/* Standalone concept menu. Keep this breakpoint paired with style.css.
 * HTML provides all links by default; JS enhances the small-screen menu.
 * Use aria-expanded for button state and hidden to keep collapsed links
 * out of keyboard navigation as well as out of sight. */
'use strict';

const menu = document.querySelector('.menu');
const nav = document.getElementById('primary-nav');
const narrow = matchMedia('(max-width: 680px)');

function showMenu(expanded) {
  menu.hidden = !narrow.matches;
  const open = expanded && narrow.matches;
  menu.setAttribute('aria-expanded', String(open));
  nav.hidden = narrow.matches && !open;
}
menu.addEventListener('click', () => showMenu(menu.getAttribute('aria-expanded') !== 'true'));
// Escape closes the menu and returns focus to the button that opened it.
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
    showMenu(false);
    menu.focus();
  }
});
// A breakpoint change can hide the focused control; move focus to a visible one.
narrow.addEventListener('change', () => {
  const navFocused = nav.contains(document.activeElement);
  const menuFocused = document.activeElement === menu;
  showMenu(false);
  if (navFocused && narrow.matches) menu.focus();
  if (menuFocused && !narrow.matches) nav.querySelector('a').focus();
});
showMenu(false);

// Only the actual demo page has this form. All other pages stop after setting
// up the menu. Form IDs in HTML and selectors here need to match.
const form = document.getElementById('project-form');
if (form) {
  const get = id => document.getElementById(id);
  // Put the checkbox inputs in an array we can filter for the selected choices.
  const checks = [...form.querySelectorAll('input[type=checkbox]')];
  get('project-fields').disabled = false;
  get('sample').addEventListener('click', () => {
    get('space').value = 'Back yard';
    get('window').value = 'In 3–6 months';
    checks.forEach(input => { input.checked = input.value === 'Low-water planting' || input.value === 'More shade'; });
    get('notes').value = 'We want a place to sit in the evening and less grass to mow.';
    get('brief-status').textContent = 'Sample details added to the form.';
  });
  // preventDefault stops navigation/submission. textContent writes plain text;
  // never use innerHTML for text entered by a visitor.
  form.addEventListener('submit', event => {
    event.preventDefault();
    get('brief-space').textContent = get('space').value;
    get('brief-window').textContent = get('window').value;
    get('brief-topics').textContent = checks.filter(input => input.checked).map(input => input.value).join(', ') || 'No priorities selected';
    get('brief-notes').textContent = get('notes').value.trim() || 'No notes added';
    get('brief-result').hidden = false;
    get('brief-placeholder').hidden = true;
    get('brief-status').textContent = 'Project brief ready. Nothing was sent.';
    get('brief-result').scrollIntoView({block: 'nearest'});
  });
  // Reset both the underlying form and the two visible result states.
  get('clear-brief').addEventListener('click', () => {
    form.reset();
    get('brief-result').hidden = true;
    get('brief-placeholder').hidden = false;
    get('brief-status').textContent = 'Demo cleared.';
    get('space').focus();
  });
}
