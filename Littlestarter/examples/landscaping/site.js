/* Local-only demo form. Shared navigation lives in ../../navigation.js. */
'use strict';

const form = document.getElementById('project-form');
if (form) {
  const get = id => document.getElementById(id);
  // Put the checkbox inputs in an array we can filter for the selected choices.
  const checks = [...form.querySelectorAll('input[type=checkbox]')];
  const result = get('brief-result'), placeholder = get('brief-placeholder'), status = get('brief-status');
  const previewFields = ['brief-space','brief-window','brief-topics','brief-notes'].map(get);
  // Store a snapshot in this page's memory only, to detect edits after preview.
  let previewValues = '';
  const currentValues = () => JSON.stringify([get('space').value,get('window').value,
    checks.map(input=>input.checked),get('notes').value]);
  function invalidatePreview(message) {
    previewValues = '';
    result.hidden = true;
    placeholder.hidden = false;
    previewFields.forEach(field=>field.textContent = '');
    status.textContent = message;
  }
  function checkPreview() {
    if (!result.hidden && previewValues !== currentValues()) {
      invalidatePreview('Details changed. Preview the project brief again to see the updated summary.');
    }
  }
  const sampleNotes = {
    'Front yard':'We would like a welcoming entrance with less lawn and seasonal plants.',
    'Back yard':'We want a place to sit in the evening and less grass to mow.',
    'Side yard':'We would like an easier path and planting that fits the narrow space.',
    'Whole property':'We want a cohesive plan with lower-water planting and useful outdoor spaces.'
  };
  get('sample').addEventListener('click', () => {
    if (!get('space').value) get('space').value = 'Back yard';
    if (!get('window').value) get('window').value = 'In 3–6 months';
    if (!checks.some(input=>input.checked)) {
      checks.forEach(input => { input.checked = input.value === 'Low-water planting' ||
        input.value === (get('space').value === 'Back yard' ? 'More shade' : 'Patio or paths'); });
    }
    get('notes').value = sampleNotes[get('space').value];
    invalidatePreview('Sample details added. Preview the project brief when you are ready.');
    get('space').focus();
  });
  // Editing keeps the draft, but removes all old preview text and actions.
  form.addEventListener('input',checkPreview);
  form.addEventListener('change',checkPreview);
  window.addEventListener('pageshow',checkPreview);
  // preventDefault stops navigation/submission. textContent writes plain text;
  // never use innerHTML for text entered by a visitor.
  form.addEventListener('submit', event => {
    event.preventDefault();
    get('brief-space').textContent = get('space').value;
    get('brief-window').textContent = get('window').value;
    get('brief-topics').textContent = checks.filter(input => input.checked).map(input => input.value).join(', ') || 'No priorities selected';
    get('brief-notes').textContent = get('notes').value.trim() || 'No notes added';
    previewValues = currentValues();
    result.hidden = false;
    placeholder.hidden = true;
    status.textContent = 'Project brief ready. Nothing was sent or saved.';
    get('brief-title').focus();
  });
  get('edit-brief').addEventListener('click',() => {
    invalidatePreview('Edit your details, then preview the project brief again.');
    get('space').focus();
  });
  // Clear both the underlying form and the preview, never any site storage.
  document.querySelectorAll('[data-clear-demo]').forEach(button=>button.addEventListener('click',() => {
    form.reset();
    invalidatePreview('Demo cleared. Choose an area to start again.');
    get('space').focus();
  }));
  get('project-fields').disabled = false;
}
