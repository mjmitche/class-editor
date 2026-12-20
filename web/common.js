export const api = async (path, {method = 'GET', body} = {}) => {
    let res;
    try {
        res = await fetch(path, {
            method, headers: body ? {'Content-Type': 'application/json'} : {}, body: body && JSON.stringify(body)
        });
    } catch {
        throw new Error("Can't reach the class site. Check your connection and try again.");
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && !path.endsWith('/login')) location.href = '/login';
    if (!res.ok) throw new Error(data.error ?? 'Something went wrong.');
    return data;
};

// el('p', {class: 'soft'}, 'text', child) - text is never treated as HTML
export const el = (tag, props = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
        if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
        else if (v === true) node.setAttribute(k, '');
        else if (v !== false && v != null) node.setAttribute(k, v);
    }
    node.append(...children.filter(c => c != null && c !== false));
    return node;
};

export const when = ms => new Date(ms).toLocaleString([], {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'});

// Shows a dialog. Each action is [label, class, function]; a failed action shows its error.
export const dialog = (title, content, actions = []) => {
    const error = el('p', {class: 'error', role: 'alert'});
    const buttons = el('div', {class: 'row'});
    const box = el('dialog', {'aria-label': title}, el('h2', {}, title), ...content, error, buttons);
    for (const [label, cls, fn] of actions) {
        buttons.append(el('button', {class: cls, onclick: async e => {
            const b = e.currentTarget;
            b.disabled = true;
            error.textContent = '';
            try {
                if (await fn() !== false) box.close();
            } catch (err) {
                error.textContent = err.message;
            }
            b.disabled = false;
        }}, label));
    }
    buttons.append(el('button', {onclick: () => box.close()}, actions.length ? 'Cancel' : 'Close'));
    box.addEventListener('close', () => box.remove());
    document.body.append(box);
    box.showModal();
    return box;
};

export const header = async () => {
    const me = await api('/api/me');
    document.title = me.siteName;
    document.querySelector('header').append(
        el('a', {href: '/'}, el('img', {src: '/web/logo.svg', alt: me.siteName})),
        el('span', {class: 'who'}, me.username),
        el('button', {class: 'small', onclick: async () => {
            await api('/api/logout', {method: 'POST'});
            location.href = '/login';
        }}, 'Sign out')
    );
    return me;
};

const showVersions = async (project, reload) => {
    const versions = await api(`/api/projects/${project.id}/versions`);
    const list = el('ul', {}, ...versions.map(v => el('li', {}, when(v.savedAt), el('button', {
        class: 'small',
        onclick: async e => {
            e.currentTarget.disabled = true;
            try {
                await api(`/api/projects/${project.id}/versions/${v.id}/restore`, {method: 'POST'});
                box.close();
                reload();
            } catch (err) {
                box.querySelector('.error').textContent = err.message;
            }
        }
    }, 'Restore'))));
    const box = dialog(`Older versions of ${project.title}`, [
        el('p', {class: 'soft'}, versions.length ?
            'Close the project in other tabs before you restore. The current version is kept in this list too.' :
            'No older versions yet. The site keeps one about every 10 minutes while the project is being changed.'),
        list
    ]);
};

export const card = (project, {reload, mine, showOwner}) => {
    const link = `/editor?id=${project.id}`;
    const fail = fn => () => fn().catch(e => dialog('That didn\'t work', [el('p', {}, e.message)]));
    return el('article', {class: `card${project.deletedAt ? ' deleted' : ''}`},
        el('a', {class: 'pic', href: link, tabindex: -1, 'aria-hidden': 'true'},
            project.hasThumbnail && el('img', {src: `/api/projects/${project.id}/thumbnail`, alt: '', loading: 'lazy'})),
        el('div', {class: 'info'},
            el('a', {class: 'title', href: link}, project.title),
            showOwner && el('div', {}, `${project.owner}${project.className ? ` (${project.className})` : ''}`),
            el('div', {class: 'soft'}, project.deletedAt ? `Deleted ${when(project.deletedAt)}` : `Saved ${when(project.updatedAt)}`),
            el('div', {class: 'actions'},
                el('a', {class: 'button small', href: `/api/projects/${project.id}/download`}, 'Download'),
                el('button', {class: 'small', onclick: fail(() => showVersions(project, reload))}, 'Versions'),
                project.deletedAt ? el('button', {class: 'small', onclick: fail(async () => {
                    await api(`/api/projects/${project.id}/undelete`, {method: 'POST'});
                    reload();
                })}, 'Undelete') : mine && el('button', {class: 'small danger', onclick: () => dialog(
                    `Delete ${project.title}?`,
                    [el('p', {}, 'Your teacher can bring it back if you change your mind.')],
                    [['Delete', 'danger', async () => {
                        await api(`/api/projects/${project.id}`, {method: 'DELETE'});
                        reload();
                    }]]
                )}, 'Delete'))));
};
