// "Scan text" page: paste text or upload a .zip, then poll the scan until it finishes.
import { ApiError } from './api.js';
import { showError } from './ui.js';
import { pollScan, renderScan } from './scan-view.js';

const MAX_ZIP = 5 * 1024 * 1024;
const form = document.getElementById('scan-form');
const textInput = document.getElementById('scan-text');
const zipInput = document.getElementById('scan-zip');
const errorBox = document.getElementById('scan-form-error');
const submit = document.getElementById('scan-submit');

function fail(message) {
  errorBox.textContent = message;
  errorBox.hidden = false;
}

/** Build the request: a zip upload (raw bytes) wins over pasted text. Returns null if there's nothing to scan. */
async function buildRequest() {
  const file = zipInput.files[0];
  if (file) {
    if (file.size > MAX_ZIP) throw new ApiError(413, 'TOO_LARGE', 'The zip is larger than 5 MB.');
    return {
      url: `/api/scans/text?filename=${encodeURIComponent(file.name)}`,
      init: { method: 'POST', headers: { 'content-type': 'application/zip' }, body: await file.arrayBuffer() },
    };
  }
  if (textInput.value.trim()) {
    return {
      url: '/api/scans/text',
      init: { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: textInput.value }) },
    };
  }
  return null;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  errorBox.hidden = true;
  submit.disabled = true;
  submit.textContent = 'Scanning…';
  try {
    const request = await buildRequest();
    if (!request) {
      textInput.focus();
      fail('Paste some text or choose a .zip file.');
      return;
    }
    const res = await fetch(request.url, request.init);
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new ApiError(res.status, json?.error?.code ?? 'ERROR', json?.error?.message ?? `Request failed (${res.status})`);

    const section = document.getElementById('scan-section');
    section.hidden = false;
    await pollScan(json.data.id, (scan) => renderScan(document.getElementById('scan-result'), scan));
    section.scrollIntoView({ block: 'start' });
  } catch (err) {
    if (err instanceof ApiError) fail(err.message);
    else showError(err);
  } finally {
    submit.disabled = false;
    submit.textContent = 'Scan';
  }
});
