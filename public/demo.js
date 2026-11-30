// Dependency Radar demo: each step sends one real request to the API and shows the response.
// Ids created along the way are remembered and filled into later URLs ({projectId}, {depId}).

const state = { projectId: null, depId: null, next: 0 };

const STEPS = [
  { title: 'Check the database connection', method: 'GET', path: '/api/health' },
  { title: 'List all projects', method: 'GET', path: '/api/projects' },
  {
    title: 'Create a project', method: 'POST', path: '/api/projects',
    body: { name: 'Demo App', description: 'Live demo' },
    save: (json) => { state.projectId = json.data.id; },
  },
  {
    title: 'Add two dependencies in one request', method: 'POST', path: '/api/projects/{projectId}/dependencies',
    body: [
      { name: 'express', versionSpec: '^5.1.0' },
      { name: 'jest', versionSpec: '^29.7.0', depType: 'dev' },
    ],
    save: (json) => { state.depId = json.data[0].id; },
  },
  { title: 'Check the rows in PostgreSQL (run in a terminal)', command: "psql dependency_radar -c 'SELECT * FROM projects;'" },
  { title: 'Read the project with its dependencies', method: 'GET', path: '/api/projects/{projectId}' },
  {
    title: 'Update the project', method: 'PATCH', path: '/api/projects/{projectId}',
    body: { description: 'Updated during demo' },
  },
  {
    title: 'Update a dependency', method: 'PATCH', path: '/api/dependencies/{depId}',
    body: { versionSpec: '^5.2.0', notes: 'Bumped for demo' },
  },
  {
    title: 'Send invalid data (expect 400)', method: 'POST', path: '/api/projects/{projectId}/dependencies',
    body: { name: 'React', versionSpec: 'latest' },
  },
  {
    title: 'Duplicate project name (expect 409)', method: 'POST', path: '/api/projects',
    body: { name: 'demo app' },
  },
  { title: 'Delete the project (expect 204)', method: 'DELETE', path: '/api/projects/{projectId}' },
  { title: 'Confirm the project is gone (expect 404)', method: 'GET', path: '/api/projects/{projectId}' },
  { title: 'Confirm its dependency was deleted too (expect 404)', method: 'GET', path: '/api/dependencies/{depId}' },
  { title: 'Run the automated tests (run in a terminal)', command: 'npm test' },
];

const items = []; // per step: { url, body, output }

/** Fill {projectId} / {depId} into a path. Returns null if an id isn't known yet. */
function resolve(path) {
  let missing = false;
  const result = path.replace(/\{(\w+)\}/g, (_, key) => {
    if (state[key] == null) missing = true;
    return state[key] ?? `{${key}}`;
  });
  return missing ? null : result;
}

function refresh() {
  document.getElementById('project-id').textContent = state.projectId ?? 'none';
  document.getElementById('dep-id').textContent = state.depId ?? 'none';
  STEPS.forEach((step, i) => {
    if (step.path) items[i].url.textContent = `${step.method} ${resolve(step.path) ?? step.path}`;
  });
}

async function run(i) {
  const step = STEPS[i];
  const { body, output } = items[i];
  state.next = i + 1;

  const path = resolve(step.path);
  if (!path) {
    output.textContent = state.projectId == null
      ? 'No project yet: run step 3 "Create a project" first (or use "Run next step").'
      : 'No dependency yet: run step 4 "Add two dependencies" first.';
    return;
  }

  const options = { method: step.method, headers: {} };
  if (body) {
    options.headers['content-type'] = 'application/json';
    options.body = body.value; // sent exactly as typed
  }

  output.textContent = 'Running…';
  const started = performance.now();
  try {
    const res = await fetch(path, options);
    const text = await res.text();
    const ms = Math.round(performance.now() - started);
    const json = text ? JSON.parse(text) : null;

    if (res.ok && step.save) step.save(json);
    if (step.path === '/api/health') {
      document.getElementById('health').textContent = res.ok ? `up (${json.database.latencyMs} ms)` : 'DOWN';
    }

    let headers = '';
    if (step.method === 'DELETE') res.headers.forEach((value, name) => { headers += `${name}: ${value}\n`; });

    output.textContent =
      `HTTP ${res.status} ${res.statusText}  (${ms} ms)\n` +
      headers +
      (json ? `\n${JSON.stringify(json, null, 2)}` : '\n(no response body)');
    refresh();
  } catch (err) {
    output.textContent = `No response: ${err.message}. Is "npm run dev" running?`;
  }
}

function runNext() {
  // Skip terminal-only steps; they're shown for the presenter to run by hand.
  while (state.next < STEPS.length && STEPS[state.next].command) state.next += 1;
  if (state.next >= STEPS.length) {
    alert('All steps done. Click "Reset demo" to start again.');
    return;
  }
  items[state.next].li.scrollIntoView({ block: 'start' });
  run(state.next);
}

async function reset() {
  // Delete any "Demo App" left over from a previous run, then clear the page.
  const res = await fetch('/api/projects?search=Demo%20App&limit=100');
  const json = await res.json();
  for (const p of json.data) {
    if (p.name.toLowerCase() === 'demo app') await fetch(`/api/projects/${p.id}`, { method: 'DELETE' });
  }
  state.projectId = null;
  state.depId = null;
  state.next = 0;
  STEPS.forEach((step, i) => {
    if (items[i].output) items[i].output.textContent = ''; // terminal steps have no output box
    if (step.body) items[i].body.value = JSON.stringify(step.body, null, 2);
  });
  refresh();
  window.scrollTo(0, 0);
}

// Build the list of steps.
const list = document.getElementById('steps');
STEPS.forEach((step, i) => {
  const li = document.createElement('li');
  const title = document.createElement('h3');
  title.textContent = step.title;
  li.append(title);
  const item = { li, url: null, body: null, output: null };

  if (step.command) {
    const code = document.createElement('pre');
    code.textContent = step.command;
    li.append(code);
  } else {
    const line = document.createElement('p');
    item.url = document.createElement('code');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Run';
    button.addEventListener('click', () => run(i));
    line.append(item.url, ' ', button);
    li.append(line);

    if (step.body) {
      item.body = document.createElement('textarea');
      item.body.rows = 6;
      item.body.cols = 60;
      item.body.value = JSON.stringify(step.body, null, 2);
      li.append(item.body);
    }

    item.output = document.createElement('pre');
    li.append(item.output);
  }

  list.append(li);
  items.push(item);
});

document.getElementById('next').addEventListener('click', runNext);
document.getElementById('reset').addEventListener('click', reset);
refresh();
