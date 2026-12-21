'use strict';

// The setup link's token is used only for the activation request, not saved in storage.
const activating = location.pathname.replace(/\/$/, '') === '/activate';
const params = new URLSearchParams(location.search);
const token = new URLSearchParams(location.hash.slice(1)).get('token') || params.get('token');
const returnTo = params.get('next');
const documentPath = /^\/document\/[A-Za-z0-9_-]+$/.test(returnTo || '') ? returnTo : null;
// Capture the one-time secret in memory and remove it from browser history.
if (activating && token) history.replaceState(null, '', '/activate');
const form = document.querySelector('#login-form');
const submit = document.querySelector('#login-submit');
const error = document.querySelector('#login-error');
const password = form.elements.password;

function showError(message) {
  error.textContent = message;
  error.hidden = false;
}

if (!activating && params.get('google') === 'failed') {
  showError('Google sign-in could not be completed. Select your Flourish Web Studio Google account or sign in with your password.');
  history.replaceState(null, '', '/login');
}

if (activating) {
  document.title = 'Set up your account | Flourish Web Studio';
  document.querySelector('#login-heading').textContent = 'Set your password.';
  document.querySelector('#login-eyebrow').textContent = 'Client invitation';
  document.querySelector('#login-caption').textContent = 'Choose a password to finish setting up your Flourish account.';
  document.querySelector('#password-label').textContent = 'New password';
  document.querySelector('#email-row').hidden = true;
  form.elements.email.required = false;
  form.elements.email.disabled = true;
  password.autocomplete = 'new-password';
  password.minLength = 12;
  document.querySelector('#password-note').hidden = false;
  submit.textContent = 'Set password and sign in';
  if (!token) {
    submit.disabled = true;
    showError('This invitation is missing its setup code. Ask Flourish Web Studio to send you a new link.');
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submit.disabled) return;
  error.hidden = true;
  const label = submit.textContent;
  submit.disabled = true;
  submit.textContent = activating ? 'Setting up your account…' : 'Signing in…';
  try {
    const response = await fetch(activating ? '/api/auth/activate' : '/api/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(activating ? { token, password: password.value } :
        { email: form.elements.email.value.trim(), password: password.value }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not sign in. Please try again.');
    if (!['owner', 'client'].includes(result.user?.role)) throw new Error('Could not open your workspace.');
    location.replace(!activating && documentPath ? documentPath : (result.user.role === 'owner' ? '/owner' : '/client'));
  } catch (err) {
    showError(err instanceof SyntaxError || err instanceof TypeError
      ? 'Could not reach the portal. Check your connection and try again.' : err.message);
  } finally {
    submit.disabled = false;
    submit.textContent = label;
  }
});
