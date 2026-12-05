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
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || menu.getAttribute('aria-expanded') !== 'true') return;
  showMenu(false);
  menu.focus();
});
compact.addEventListener('change', () => {
  const menuFocused = document.activeElement === menu;
  const navFocused = nav.contains(document.activeElement);
  showMenu(false);
  if (compact.matches && navFocused) menu.focus();
  if (!compact.matches && menuFocused) nav.querySelector('a').focus();
});
showMenu(false);

const form = document.getElementById('estimate-form');
if (form) {
  const fields = document.getElementById('estimate-fields');
  const project = document.getElementById('project');
  const timeline = document.getElementById('timeline');
  const details = document.getElementById('details');
  const next = document.getElementById('next-info');
  const result = document.getElementById('estimate-result');
  const title = document.getElementById('result-title');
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
