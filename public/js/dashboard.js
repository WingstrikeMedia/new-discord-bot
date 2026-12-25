const select = document.querySelector('#guild-select');
const grid = document.querySelector('#module-grid');
const user = document.querySelector('#username');
const count = document.querySelector('#module-count');
const empty = document.querySelector('#server-empty');

async function api(url, options = {}) {
  const response = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...options });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function render(items) {
  count.textContent = `${items.filter((module) => module.enabled).length} enabled · ${items.length} total`;
  grid.replaceChildren();
  for (const module of items) {
    const card = document.createElement('article');
    card.className = 'module-card';
    const top = document.createElement('div');
    top.className = 'module-top';
    const title = document.createElement('h3');
    title.textContent = module.name;
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = module.status === 'active' ? 'Available' : 'Coming soon';
    top.append(title, tag);
    const description = document.createElement('p');
    description.textContent = module.description;
    const label = document.createElement('label');
    label.className = 'toggle';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = module.enabled;
    input.disabled = module.status !== 'active';
    input.addEventListener('change', async () => {
      try {
        await api(`/api/guilds/${select.value}/modules/${module.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ enabled: input.checked })
        });
      } catch (error) {
        input.checked = !input.checked;
        alert(error.message);
      }
    });
    label.append(input, document.createTextNode(module.status === 'active' ? 'Enabled for this server' : 'Not available yet'));
    card.append(top, description, label);
    grid.append(card);
  }
}

async function load() {
  if (!select.value) return;
  grid.textContent = 'Loading modules…';
  try {
    render((await api(`/api/guilds/${select.value}/modules`)).modules);
  } catch (error) {
    grid.textContent = error.message;
  }
}

async function init() {
  try {
    const data = await api('/api/me');
    user.textContent = data.user.username;
    select.replaceChildren();
    for (const guild of data.guilds) {
      const option = document.createElement('option');
      option.value = guild.id;
      option.textContent = guild.name;
      select.append(option);
    }
    if (!data.guilds.length) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = 'No managed servers';
      select.append(option);
      empty.hidden = false;
      grid.textContent = 'Invite the bot to a server you manage to begin configuring it.';
      count.textContent = 'No servers';
      return;
    }
    empty.hidden = true;
    select.addEventListener('change', load);
    await load();
  } catch (error) {
    grid.textContent = error.message;
  }
}

init();
