const pageTitles = {
  overview: 'Overview',
  modules: 'Feature modules',
  community: 'Roles & verification',
  news: 'News publisher',
  design: 'Design studio',
  surveys: 'Polls & surveys',
  moderation: 'Moderation',
  tickets: 'Tickets'
};
const currentPage = location.pathname.split('/').filter(Boolean)[1] || 'overview';
document.querySelectorAll('[data-page-section]').forEach(section => {
  section.hidden = section.dataset.pageSection !== currentPage;
});
document.querySelectorAll('.nav-link[data-page]').forEach(link => {
  const active = link.dataset.page === currentPage;
  link.classList.toggle('active', active);
  if (active) link.setAttribute('aria-current', 'page');
  else link.removeAttribute('aria-current');
});
const pageTitle = document.querySelector('#page-title');
if (pageTitle) pageTitle.textContent = pageTitles[currentPage] || 'Overview';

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
  if (!grid || !count) return;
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
  if (!select?.value || !grid) return;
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
    const installedGuilds = data.guilds.filter(guild => guild.botInstalled);
    const missingGuilds = data.guilds.filter(guild => !guild.botInstalled);
    for (const guild of installedGuilds) {
      const option = document.createElement('option');
      option.value = guild.id;
      option.textContent = guild.name;
      select.append(option);
    }
    let invitePanel = document.querySelector('#servers-to-add');
    if (!invitePanel) {
      invitePanel = document.createElement('section');
      invitePanel.id = 'servers-to-add';
      invitePanel.className = 'server-empty';
      select.closest('.server-select-label')?.insertAdjacentElement('afterend', invitePanel);
    }
    invitePanel.replaceChildren();
    if (missingGuilds.length) {
      const heading = document.createElement('h3');
      heading.textContent = 'Your other servers';
      const description = document.createElement('p');
      description.className = 'muted';
      description.textContent = 'Add OrbitBot to these servers to manage them from this dashboard.';
      invitePanel.append(heading, description);
      for (const guild of missingGuilds) {
        const row = document.createElement('p');
        const link = document.createElement('a');
        link.className = 'button primary';
        link.href = `/invite/${encodeURIComponent(guild.id)}`;
        link.textContent = `Add OrbitBot to ${guild.name}`;
        row.append(link);
        invitePanel.append(row);
      }
      invitePanel.hidden = false;
    } else {
      invitePanel.hidden = true;
    }
    if (!installedGuilds.length) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = 'No servers with OrbitBot installed';
      select.append(option);
      empty.hidden = false;
      if (grid) grid.textContent = 'Use the Add OrbitBot links above to install the bot in your servers.';
      if (count) count.textContent = 'No connected servers';
      return;
    }
    empty.hidden = true;
    select.addEventListener('change', load);
    await load();
  } catch (error) {
    if (grid) grid.textContent = error.message;
  }
}

init();


const roleForm = document.querySelector('#role-panel-form');
const verificationForm = document.querySelector('#verification-form');
const panels = document.querySelector('#community-panels');
const newsWebhookForm = document.querySelector('#news-webhook-form');
const newsPublishForm = document.querySelector('#news-publish-form');
const newsHistory = document.querySelector('#news-history');
const newsWebhookState = document.querySelector('#news-webhook-state');
const disconnectNewsWebhook = document.querySelector('#disconnect-news-webhook');

function setOptions(element, items, placeholder, multiple = false) {
  element.replaceChildren();
  if (!multiple) {
    const first = document.createElement('option');
    first.value = '';
    first.textContent = placeholder;
    element.append(first);
  }
  for (const item of items) {
    const option = document.createElement('option');
    option.value = item.id;
    option.textContent = item.name;
    element.append(option);
  }
}

async function loadCommunity() {
  if (!select.value || !roleForm || !verificationForm) return;
  const guildId = select.value;
  try {
    const resources = await api(`/api/guilds/${guildId}/community/resources`);
    const permissionMessage = resources.canManageRoles ? '' : 'The bot needs Manage Roles permission before these panels can assign roles.';
    if (newsWebhookForm) {
      setOptions(newsWebhookForm.elements.channelId, resources.channels, 'Choose a news channel…');
      newsWebhookForm.querySelector('.form-status').textContent = resources.canManageWebhooks ? '' : 'The bot needs Manage Webhooks permission to create a webhook.';
    }
    roleForm.querySelector('.form-status').textContent = permissionMessage;
    verificationForm.querySelector('.form-status').textContent = permissionMessage;
    for (const form of [roleForm, verificationForm]) setOptions(form.elements.channelId, resources.channels, 'Choose a channel…');
    setOptions(roleForm.elements.roleIds, resources.roles, '', true);
    setOptions(verificationForm.elements.verifiedRoleId, resources.roles, 'Choose a role…');
    setOptions(verificationForm.elements.unverifiedRoleId, resources.roles, 'Do not remove a role');
    const data = await api(`/api/guilds/${guildId}/community`);
    panels.replaceChildren();
    const entries = [
      ...data.rolePanels.map(panel => ({ kind: 'Role selector', title: panel.title, channel: panel.channel_id, id: panel.id, panel })),
      ...data.verificationPanels.map(panel => ({ kind: 'Rules & verification', title: panel.title, channel: panel.channel_id, id: panel.id, panel }))
    ];
    if (!entries.length) { panels.textContent = 'No panels published for this server yet.'; return; }
    for (const entry of entries) {
      const row = document.createElement('div');
      row.className = 'panel-row';
      const label = document.createElement('span');
      label.textContent = `${entry.kind}: ${entry.title}`;
      const meta = document.createElement('small');
      meta.textContent = `Channel ${entry.channel} · ID ${entry.id.slice(0,8)}`;
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'button subtle';
      edit.textContent = 'Edit';
      edit.addEventListener('click', () => {
        if (entry.kind === 'Role selector') {
          roleForm.dataset.editId = entry.id;
          roleForm.elements.title.value = entry.panel.title;
          roleForm.elements.channelId.value = entry.panel.channel_id;
          roleForm.elements.description.value = entry.panel.description || '';
          const allowed = new Set(entry.panel.roles || []);
          for (const option of roleForm.elements.roleIds.options) option.selected = allowed.has(option.value);
          roleForm.querySelector('button[type="submit"]').textContent = 'Save role selector';
          roleForm.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } else {
          verificationForm.dataset.editId = entry.id;
          verificationForm.elements.title.value = entry.panel.title;
          verificationForm.elements.channelId.value = entry.panel.channel_id;
          verificationForm.elements.rulesText.value = entry.panel.rules_text;
          verificationForm.elements.verifiedRoleId.value = entry.panel.verified_role_id;
          verificationForm.elements.unverifiedRoleId.value = entry.panel.unverified_role_id || '';
          verificationForm.querySelector('button[type="submit"]').textContent = 'Save rules panel';
          verificationForm.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'button subtle';
      remove.textContent = 'Delete';
      remove.addEventListener('click', async () => {
        if (!confirm(`Delete this ${entry.kind.toLowerCase()} panel?`)) return;
        try {
          const endpoint = entry.kind === 'Role selector' ? 'role-panels' : 'verification-panels';
          await api(`/api/guilds/${select.value}/community/${endpoint}/${entry.id}`, { method: 'DELETE' });
          await loadCommunity();
        } catch (error) { alert(error.message); }
      });
      row.append(label, meta, edit, remove);
      panels.append(row);
    }
  } catch (error) {
    panels.textContent = error.message;
  }
}

async function submitCommunityForm(form, endpoint, payload) {
  const status = form.querySelector('.form-status');
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  status.textContent = 'Publishing…';
  try {
    const editId = form.dataset.editId;
    const url = `/api/guilds/${select.value}/community/${endpoint}${editId ? `/${editId}` : ''}`;
    await api(url, { method: editId ? 'PATCH' : 'POST', body: JSON.stringify(payload) });
    status.textContent = editId ? 'Changes saved.' : 'Published successfully.';
    delete form.dataset.editId;
    form.reset();
    button.textContent = endpoint === 'role-panels' ? 'Publish role selector' : 'Publish rules panel';
    await loadCommunity();
  } catch (error) {
    status.textContent = error.message;
  } finally { button.disabled = false; }
}

roleForm?.addEventListener('submit', event => {
  event.preventDefault();
  const values = new FormData(roleForm);
  const roleIds = [...roleForm.elements.roleIds.selectedOptions].map(option => option.value);
  submitCommunityForm(roleForm, 'role-panels', {
    title: values.get('title'), channelId: values.get('channelId'),
    description: values.get('description'), roleIds
  });
});

verificationForm?.addEventListener('submit', event => {
  event.preventDefault();
  const values = new FormData(verificationForm);
  submitCommunityForm(verificationForm, 'verification-panels', {
    title: values.get('title'), channelId: values.get('channelId'),
    rulesText: values.get('rulesText'), verifiedRoleId: values.get('verifiedRoleId'),
    unverifiedRoleId: values.get('unverifiedRoleId')
  });
});


async function loadNews() {
  if (!select.value || !newsWebhookForm || !newsPublishForm) return;
  try {
    const data = await api(`/api/guilds/${select.value}/news`);
    const webhook = data.webhook;
    newsWebhookState.textContent = webhook
      ? `Connected: ${webhook.name} · Channel ID ${webhook.channel_id}`
      : 'No webhook connected. Create one before publishing news.';
    disconnectNewsWebhook.hidden = !webhook;
    newsPublishForm.querySelector('button[type="submit"]').disabled = !webhook;
    if (webhook) newsWebhookForm.elements.channelId.value = webhook.channel_id;
    newsHistory.replaceChildren();
    if (!data.posts.length) {
      newsHistory.textContent = 'No announcements have been published for this server yet.';
    } else {
      for (const post of data.posts) {
        const row = document.createElement('div');
        row.className = 'panel-row';
        const details = document.createElement('div');
        const title = document.createElement('strong');
        title.textContent = post.title;
        const body = document.createElement('p');
        body.className = 'news-post-body';
        body.textContent = post.body;
        const meta = document.createElement('small');
        meta.textContent = `Published ${post.created_at} · Channel ${post.channel_id}`;
        details.append(title, body, meta);
        row.append(details);
        newsHistory.append(row);
      }
    }
  } catch (error) {
    newsHistory.textContent = error.message;
  }
}

newsWebhookForm?.addEventListener('submit', async event => {
  event.preventDefault();
  const status = newsWebhookForm.querySelector('.form-status');
  const button = newsWebhookForm.querySelector('button[type="submit"]');
  const values = new FormData(newsWebhookForm);
  button.disabled = true;
  status.textContent = 'Creating webhook…';
  try {
    await api(`/api/guilds/${select.value}/news/webhook`, {
      method:'POST',
      body:JSON.stringify({ channelId:values.get('channelId'), name:values.get('name') })
    });
    status.textContent = 'News webhook connected.';
    await loadNews();
  } catch (error) {
    status.textContent = error.message;
  } finally { button.disabled = false; }
});

newsPublishForm?.addEventListener('submit', async event => {
  event.preventDefault();
  const status = newsPublishForm.querySelector('.form-status');
  const button = newsPublishForm.querySelector('button[type="submit"]');
  const values = new FormData(newsPublishForm);
  button.disabled = true;
  status.textContent = 'Publishing…';
  try {
    await api(`/api/guilds/${select.value}/news/publish`, {
      method:'POST',
      body:JSON.stringify({ title:values.get('title'), body:values.get('body'), link:values.get('link') })
    });
    status.textContent = 'Announcement published to Discord.';
    newsPublishForm.reset();
    await loadNews();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = !newsWebhookState.textContent.startsWith('Connected:');
  }
});

disconnectNewsWebhook?.addEventListener('click', async () => {
  if (!confirm('Disconnect and delete the platform news webhook for this server?')) return;
  try {
    await api(`/api/guilds/${select.value}/news/webhook`, { method:'DELETE' });
    await loadNews();
  } catch (error) { alert(error.message); }
});

const originalLoad = load;
load = async function () {
  await originalLoad();
  await loadCommunity();
  await loadNews();
};


const designForm = document.querySelector('#design-form');
const designKind = document.querySelector('#design-kind');
const designPreview = document.querySelector('#design-preview');
const designPreviewAuthor = document.querySelector('#design-preview-author');
const designPreviewTitle = document.querySelector('#design-preview-title');
const designPreviewBody = document.querySelector('#design-preview-body');
const designPreviewFooter = document.querySelector('#design-preview-footer');
let designCache = {};

function updateDesignPreview() {
  if (!designForm) return;
  const values = Object.fromEntries(new FormData(designForm).entries());
  designPreview.style.setProperty('--design-accent', values.color || '#5865F2');
  designPreviewAuthor.textContent = values.author || ' ';
  designPreviewTitle.textContent = designKind.value === 'news' ? 'Server announcement' : designKind.value === 'roles' ? 'Choose your roles' : 'Server rules';
  designPreviewBody.textContent = designKind.value === 'news'
    ? 'Your announcement content will appear here.'
    : designKind.value === 'roles' ? 'Choose the roles you would like to receive.' : 'Your rules and verification instructions will appear here.';
  designPreviewFooter.textContent = values.footer || ' ';
  for (const group of designForm.querySelectorAll('[data-design-for]')) group.hidden = group.dataset.designFor !== designKind.value;
}

function applyDesignToForm(design = {}) {
  for (const field of designForm.querySelectorAll('[data-design-field]')) {
    field.value = design[field.dataset.designField] ?? (field.name === 'color' ? '#5865F2' : '');
  }
  updateDesignPreview();
 
}

async function loadDesign() {
  if (!select.value || !designForm) return;
  try {
    const data = await api(`/api/guilds/${select.value}/design`);
    designCache = data.designs || {};
    applyDesignToForm(designCache[designKind.value] || {});
  } catch (error) {
    designForm.querySelector('.form-status').textContent = error.message;
  }
}

designKind?.addEventListener('change', () => applyDesignToForm(designCache[designKind.value] || {}));
designForm?.addEventListener('input', updateDesignPreview);
designForm?.addEventListener('submit', async event => {
  event.preventDefault();
  const status = designForm.querySelector('.form-status');
  const button = designForm.querySelector('button[type="submit"]');
  const values = Object.fromEntries(new FormData(designForm).entries());
  delete values.kind;
  button.disabled = true;
  status.textContent = 'Saving design…';
  try {
    const result = await api(`/api/guilds/${select.value}/design/${designKind.value}`, {
      method: 'PUT', body: JSON.stringify(values)
    });
    designCache[designKind.value] = result.design;
    status.textContent = 'Design saved for this server.';
  } catch (error) {
    status.textContent = error.message;
  } finally { button.disabled = false; }
});

const loadWithDesign = load;
load = async function () {
  await loadWithDesign();
  await loadDesign();
};
updateDesignPreview();
const moderationSettingsForm = document.querySelector('#moderation-settings-form');
const moderationCases = document.querySelector('#moderation-cases');
const moderationActivity = document.querySelector('#moderation-activity');
const ticketPanelForm = document.querySelector('#ticket-panel-form');
const ticketCategoryForm=document.querySelector('#ticket-category-form');
const ticketCategoryList=document.querySelector('#ticket-category-list');
const ticketCategoryCancel=document.querySelector('#ticket-category-cancel');
const ticketPanelState = document.querySelector('#ticket-panel-state');
const ticketList = document.querySelector('#ticket-list');
const ticketPermissionNote = document.querySelector('#ticket-permission-note');

async function loadModeration() {
  if (!select.value || !moderationSettingsForm) return;
  try {
    const data = await api(`/api/guilds/${select.value}/moderation`);
    setOptions(moderationSettingsForm.elements.logChannelId, data.logChannels, 'Do not send logs');
    moderationSettingsForm.elements.logChannelId.value = data.settings.log_channel_id || '';
    const auditPermission = document.querySelector('#moderation-audit-permission');
    if (auditPermission) auditPermission.textContent = data.canViewAuditLog
      ? 'Discord audit-log access is enabled. Discord-side moderator actions and platform actions are being recorded here.'
      : 'The bot is missing View Audit Log. Platform actions are still recorded, but Discord-side moderator actions will not appear until this permission is granted.';
    moderationActivity.replaceChildren();
    if (!data.activity?.length) {
      moderationActivity.textContent = 'No moderator activity has been recorded yet.';
    } else {
      const sourceLabels = {
        discord_audit: 'Discord audit log',
        slash_command: 'Bot command',
        ticket: 'Ticket system',
        dashboard: 'Dashboard'
      };
      for (const item of data.activity) {
        const row = document.createElement('div');
        row.className = 'panel-row';
        const detail = document.createElement('div');
        const heading = document.createElement('strong');
        heading.textContent = item.action.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' ').replace(/^./, char => char.toUpperCase());
        const meta = document.createElement('small');
        const actor = item.actor_id ? `Moderator / actor ${item.actor_id}` : 'Unknown actor';
        const target = item.target_id ? ` · Target ${item.target_id}` : '';
        const source = sourceLabels[item.source] || item.source;
        meta.textContent = `${source} · ${actor}${target} · ${item.created_at}`;
        detail.append(heading, meta);
        if (item.reason) {
          const reason = document.createElement('p');
          reason.className = 'muted';
          reason.textContent = item.reason;
          detail.append(reason);
        }
        const extraDetails = [];
        if (item.metadata?.channelId) extraDetails.push(`Channel ${item.metadata.channelId}`);
        if (Number.isInteger(item.metadata?.count)) extraDetails.push(`${item.metadata.count} item(s)`);
        if (item.metadata?.changes?.length) {
          const changedFields = item.metadata.changes.slice(0, 6).map(change => change.key).filter(Boolean);
          if (changedFields.length) extraDetails.push(`Changed: ${changedFields.join(', ')}`);
        }
        if (extraDetails.length) {
          const extra = document.createElement('small');
          extra.textContent = extraDetails.join(' · ');
          detail.append(extra);
        }
        row.append(detail);
        moderationActivity.append(row);
      }
    }
    moderationCases.replaceChildren();
    if (!data.cases.length) { moderationCases.textContent = 'No moderation cases have been recorded for this server.'; return; }
    for (const item of data.cases) {
      const row = document.createElement('div');
      row.className = 'panel-row';
      const detail = document.createElement('div');
      const heading = document.createElement('strong');
      heading.textContent = `#${item.id} · ${item.action.toUpperCase()} · ${item.reason}`;
      const meta = document.createElement('small');
      meta.textContent = `Member ${item.target_id} · Moderator ${item.moderator_id} · ${item.created_at}`;
      detail.append(heading, meta);
      row.append(detail);
      moderationCases.append(row);
    }
  } catch (error) {
    moderationCases.textContent = error.message;
  }
}

moderationSettingsForm?.addEventListener('submit', async event => {
  event.preventDefault();
  const status = moderationSettingsForm.querySelector('.form-status');
  const button = moderationSettingsForm.querySelector('button[type="submit"]');
  button.disabled = true;
  status.textContent = 'Saving settings…';
  try {
    await api(`/api/guilds/${select.value}/moderation/settings`, {
      method: 'PUT',
      body: JSON.stringify({ logChannelId: moderationSettingsForm.elements.logChannelId.value })
    });
    status.textContent = 'Moderation settings saved.';
    await loadModeration();
  } catch (error) { status.textContent = error.message; }
  finally { button.disabled = false; }
});

async function loadTickets() {
  if (!select.value || !ticketPanelForm) return;
  try {
    const data = await api(`/api/guilds/${select.value}/tickets`);
    setOptions(ticketPanelForm.elements.channelId, data.channels, 'Choose a panel channel…');
    setOptions(ticketPanelForm.elements.transcriptChannelId, data.transcriptChannels, 'Do not save transcripts');
    setOptions(ticketPanelForm.elements.categoryId, data.categories, 'No category');
    setOptions(ticketPanelForm.elements.supportRoleIds, data.supportRoles, '', true);
    ticketPermissionNote.textContent = data.canManageChannels
      ? 'Bot permissions look good: private ticket channels can be created.'
      : 'The bot needs Manage Channels permission in this server before members can open tickets.';
    if (data.settings) {
      ticketPanelForm.elements.channelId.value = data.settings.panel_channel_id;
      ticketPanelForm.elements.categoryId.value = data.settings.category_id || '';
      ticketPanelForm.elements.transcriptChannelId.value = data.settings.transcript_channel_id || '';
      ticketPanelForm.elements.title.value = data.settings.title;
      ticketPanelForm.elements.description.value = data.settings.description;
      const selected = new Set(data.settings.support_roles || []);
      for (const option of ticketPanelForm.elements.supportRoleIds.options) option.selected = selected.has(option.value);
      ticketPanelState.textContent = `Panel published in channel ${data.settings.panel_channel_id}.`;
    } else {
      ticketPanelState.textContent = 'No ticket panel configured.';
    }
    if(ticketCategoryForm){setOptions(ticketCategoryForm.elements.channelCategoryId,data.categories,'Use default');setOptions(ticketCategoryForm.elements.transcriptChannelId,data.transcriptChannels,'Use default');setOptions(ticketCategoryForm.elements.supportRoleIds,data.supportRoles,'',true);renderTicketCategories(data.ticketCategories||[]);}
    ticketList.replaceChildren();
    if (!data.tickets.length) { ticketList.textContent = 'No tickets have been opened in this server yet.'; return; }
    for (const ticket of data.tickets) {
      const row = document.createElement('div');
      row.className = 'panel-row';
      const detail = document.createElement('div');
      const link = document.createElement('a');
      link.href = `https://discord.com/channels/${select.value}/${ticket.channel_id}`;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = `#${ticket.channel_id}`;
      const meta = document.createElement('small');
      meta.textContent = `${ticket.status.toUpperCase()} · Owner ${ticket.owner_name || 'Unknown member'} · Opened ${ticket.created_at}${ticket.claimed_by ? ` · Claimed by ${ticket.claimed_by_name || 'Unknown member'}` : ''}`;
      detail.append(link, meta);
      row.append(detail);
      ticketList.append(row);
    }
  } catch (error) {
    ticketList.textContent = error.message;
  }
}

ticketPanelForm?.addEventListener('submit', async event => {
  event.preventDefault();
  const status = ticketPanelForm.querySelector('.form-status');
  const button = ticketPanelForm.querySelector('button[type="submit"]');
  const values = new FormData(ticketPanelForm);
  const supportRoleIds = [...ticketPanelForm.elements.supportRoleIds.selectedOptions].map(option => option.value);
  button.disabled = true;
  status.textContent = 'Publishing ticket panel…';
  try {
    await api(`/api/guilds/${select.value}/tickets/panel`, {
      method: 'POST',
      body: JSON.stringify({
        channelId: values.get('channelId'),
        categoryId: values.get('categoryId'),
        transcriptChannelId: values.get('transcriptChannelId'),
        supportRoleIds,
        title: values.get('title'),
        description: values.get('description')
      })
    });
    status.textContent = 'Ticket panel published and configuration saved.';
    await loadTickets();
  } catch (error) { status.textContent = error.message; }
  finally { button.disabled = false; }
});


function renderTicketCategories(items){if(!ticketCategoryList)return;ticketCategoryList.replaceChildren();if(!items.length){ticketCategoryList.textContent='No custom categories yet.';return;}for(const item of items){const row=document.createElement('div');row.className='panel-row';const info=document.createElement('div'),title=document.createElement('strong'),meta=document.createElement('small');title.textContent=`${item.emoji} ${item.name}`;meta.textContent=`${item.default_priority.toUpperCase()} priority · ${item.support_roles.length} support role(s)`;info.append(title,meta);const edit=document.createElement('button');edit.type='button';edit.className='button subtle';edit.textContent='Edit';edit.addEventListener('click',()=>{ticketCategoryForm.dataset.editId=item.id;ticketCategoryForm.elements.name.value=item.name;ticketCategoryForm.elements.emoji.value=item.emoji;ticketCategoryForm.elements.description.value=item.description;ticketCategoryForm.elements.color.value=item.color;ticketCategoryForm.elements.channelCategoryId.value=item.channel_category_id||'';ticketCategoryForm.elements.transcriptChannelId.value=item.transcript_channel_id||'';ticketCategoryForm.elements.defaultPriority.value=item.default_priority;const selected=new Set(item.support_roles);for(const option of ticketCategoryForm.elements.supportRoleIds.options)option.selected=selected.has(option.value);ticketCategoryForm.querySelector('button[type=submit]').textContent='Save category';ticketCategoryCancel.hidden=false;});const del=document.createElement('button');del.type='button';del.className='button subtle';del.textContent='Delete';del.addEventListener('click',async()=>{if(!confirm(`Delete category ${item.name}?`))return;try{await api(`/api/guilds/${select.value}/tickets/categories/${item.id}`,{method:'DELETE'});await loadTickets();}catch(e){alert(e.message);}});row.append(info,edit,del);ticketCategoryList.append(row);}}
function resetTicketCategoryForm(){delete ticketCategoryForm.dataset.editId;ticketCategoryForm.reset();ticketCategoryForm.elements.emoji.value='🎫';ticketCategoryForm.elements.color.value='#3986E8';ticketCategoryForm.elements.defaultPriority.value='normal';ticketCategoryForm.querySelector('button[type=submit]').textContent='Create category';ticketCategoryCancel.hidden=true;}
ticketCategoryCancel?.addEventListener('click',resetTicketCategoryForm);
ticketCategoryForm?.addEventListener('submit',async e=>{e.preventDefault();const f=ticketCategoryForm,values=new FormData(f),editId=f.dataset.editId;const payload={name:values.get('name'),emoji:values.get('emoji'),description:values.get('description'),color:values.get('color'),channelCategoryId:values.get('channelCategoryId'),transcriptChannelId:values.get('transcriptChannelId'),defaultPriority:values.get('defaultPriority'),supportRoleIds:[...f.elements.supportRoleIds.selectedOptions].map(o=>o.value)};const status=f.querySelector('.form-status'),button=f.querySelector('button[type=submit]');button.disabled=true;try{await api(`/api/guilds/${select.value}/tickets/categories${editId?'/'+editId:''}`,{method:editId?'PATCH':'POST',body:JSON.stringify(payload)});status.textContent='Category saved.';resetTicketCategoryForm();await loadTickets();}catch(err){status.textContent=err.message;}finally{button.disabled=false;}});

const loadWithModerationAndTickets = load;
load = async function () {
  await loadWithModerationAndTickets();
  await loadModeration();
  await loadTickets();
};

