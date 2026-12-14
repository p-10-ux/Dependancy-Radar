import { ApiError, api } from './api.js';
import { showError, toast } from './ui.js';

const title = document.getElementById('auth-title');
const subtitle = document.getElementById('auth-subtitle');
const errorBox = document.getElementById('auth-error');
const authForms = document.getElementById('auth-forms');
const signedInBox = document.getElementById('signed-in-box');
const signedInName = document.getElementById('signed-in-name');
const signedInEmail = document.getElementById('signed-in-email');
const signOutBtn = document.getElementById('sign-out-btn');

const tabLogin = document.getElementById('tab-login');
const tabSignup = document.getElementById('tab-signup');
const loginForm = document.getElementById('login-form');
const signupForm = document.getElementById('signup-form');
const loginSubmit = document.getElementById('login-submit');
const signupSubmit = document.getElementById('signup-submit');

function clearFormErrors(form) {
  errorBox.hidden = true;
  for (const el of form.querySelectorAll('.field-error')) {
    el.hidden = true;
    el.textContent = '';
  }
  for (const input of form.querySelectorAll('input')) {
    input.removeAttribute('aria-invalid');
  }
}

function showFieldError(input, message) {
  const errEl = document.getElementById(`${input.id}-err`);
  if (errEl) {
    errEl.textContent = message;
    errEl.hidden = false;
  }
  input.setAttribute('aria-invalid', 'true');
}

function handleFormError(form, err) {
  if (err instanceof ApiError && err.fields) {
    let firstBad;
    for (const [key, message] of Object.entries(err.fields)) {
      const input = form.elements.namedItem(key);
      if (input instanceof HTMLInputElement) {
        showFieldError(input, typeof message === 'string' ? message : String(message));
        firstBad ??= input;
      }
    }
    errorBox.textContent = err.message;
    errorBox.hidden = false;
    (firstBad ?? form.querySelector('input'))?.focus();
    return;
  }
  if (err instanceof ApiError) {
    errorBox.textContent = err.message;
    errorBox.hidden = false;
    return;
  }
  showError(err);
}

function setMode(mode) {
  const isSignup = mode === 'signup';
  clearFormErrors(loginForm);
  clearFormErrors(signupForm);
  loginForm.hidden = isSignup;
  signupForm.hidden = !isSignup;

  tabLogin.setAttribute('aria-selected', String(!isSignup));
  tabLogin.setAttribute('aria-pressed', String(!isSignup));
  tabSignup.setAttribute('aria-selected', String(isSignup));
  tabSignup.setAttribute('aria-pressed', String(isSignup));

  title.textContent = isSignup ? 'Create account' : 'Sign in';
  subtitle.textContent = isSignup
    ? 'Create a Dependency Radar account.'
    : 'Access your Dependency Radar account.';
}

tabLogin.addEventListener('click', () => setMode('login'));
tabSignup.addEventListener('click', () => setMode('signup'));

function nextUrl() {
  const raw = new URLSearchParams(window.location.search).get('next');
  if (raw && raw.startsWith('/') && !raw.startsWith('//') && raw !== '/' && raw !== '/index.html') {
    return raw;
  }
  return '/projects.html';
}

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearFormErrors(loginForm);
  loginSubmit.disabled = true;
  try {
    await api('/api/auth/login', {
      method: 'POST',
      body: {
        email: loginForm.elements.email.value,
        password: loginForm.elements.password.value,
      },
    });
    toast('Signed in', 'success');
    window.location.assign(nextUrl());
  } catch (err) {
    handleFormError(loginForm, err);
  } finally {
    loginSubmit.disabled = false;
  }
});

signupForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearFormErrors(signupForm);

  const password = signupForm.elements.password.value;
  const confirm = signupForm.elements.confirmPassword.value;
  if (password !== confirm) {
    showFieldError(signupForm.elements.confirmPassword, 'Passwords do not match');
    signupForm.elements.confirmPassword.focus();
    return;
  }

  signupSubmit.disabled = true;
  try {
    await api('/api/auth/signup', {
      method: 'POST',
      body: {
        name: signupForm.elements.name.value,
        email: signupForm.elements.email.value,
        password,
      },
    });
    toast('Account created', 'success');
    window.location.assign(nextUrl());
  } catch (err) {
    handleFormError(signupForm, err);
  } finally {
    signupSubmit.disabled = false;
  }
});

signOutBtn.addEventListener('click', async () => {
  signOutBtn.disabled = true;
  try {
    await api('/api/auth/logout', { method: 'POST' });
    signedInBox.hidden = true;
    authForms.hidden = false;
    setMode('login');
    toast('Signed out', 'success');
  } catch (err) {
    showError(err);
  } finally {
    signOutBtn.disabled = false;
  }
});

async function init() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('mode') === 'signup') {
    setMode('signup');
  }
  try {
    const { data } = await api('/api/auth/me');
    if (data?.user) {
      if (params.get('stay') !== '1') {
        window.location.assign(nextUrl());
        return;
      }
      signedInName.textContent = data.user.name;
      signedInEmail.textContent = data.user.email;
      authForms.hidden = true;
      signedInBox.hidden = false;
      title.textContent = 'Account';
      subtitle.textContent = 'You are currently signed in.';
    }
  } catch {
    /* ignore if offline */
  }
}

init();
