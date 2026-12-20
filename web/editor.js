// Starts the Scratch editor and connects it to this site's accounts and storage.
const AUTOSAVE_SECONDS = 30;

const app = document.getElementById('app');
const banner = document.getElementById('banner');
const stop = text => {
    const p = document.createElement('p');
    p.id = 'message';
    const a = document.createElement('a');
    a.href = '/';
    a.textContent = 'Back to projects';
    p.append(text, document.createElement('br'), a);
    app.replaceChildren(p);
    throw new Error(text);
};
const call = async (path, options) => {
    const res = await fetch(path, options);
    if (res.status === 401) showSignedOut();
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `HTTP ${res.status}`);
    return res.json();
};
const showSignedOut = () => {
    const a = document.createElement('a');
    a.href = '/login';
    a.target = '_blank';
    a.textContent = 'Sign in again in a new tab';
    banner.replaceChildren("You're signed out, so your work isn't saving. ", a, ', then come back here. Keep this tab open.');
    banner.hidden = false;
};

if (!globalThis.GUI) stop("The editor didn't load. Refresh the page to try again.");
const me = await call('/api/me').catch(e => stop(e.message));
let id = new URLSearchParams(location.search).get('id');
const project = id ? await call(`/api/projects/${encodeURIComponent(id)}`).catch(e => stop(e.message)) : {mine: true};
const canSave = project.mine;

const {EditorState, createStandaloneRoot, setAppElement} = globalThis.GUI;
setAppElement(app);
const state = new EditorState({});
const gui = () => state.store.getState().scratchGui;

const storage = gui().config.storage;
// Library pictures come through this site too, since scratch.mit.edu may be blocked.
storage.getLibraryAssetUrl = (assetId, format) => `${location.origin}/assets/internalapi/asset/${assetId}.${format}/get/`;

const loadingState = () => gui().projectState.loadingState;
const isSaving = () => /UPDATING|CREATING/.test(loadingState());
let edits = 0;
gui().vm.on('PROJECT_CHANGED', () => edits++);

// The editor marks a project as fully saved after every save attempt, even if the
// attempt failed or the student changed something while it was running. This marks
// it as changed again in those cases, so auto-save and Save Now keep going.
let wasSaving = false;
let saveWorked = false;
let editsAtStart = 0;
state.store.subscribe(() => {
    const saving = isSaving();
    if (saving === wasSaving) return;
    wasSaving = saving;
    if (saving) {
        saveWorked = false;
        editsAtStart = edits;
    } else if (!saveWorked || edits !== editsAtStart) {
        setTimeout(() => state.dispatch({type: 'scratch-gui/project-changed/SET_PROJECT_CHANGED', changed: true}), 50);
    }
});

let newTitle;
storage.saveProject = async (projectId, json) => {
    const creating = projectId == null;
    const saved = await call(creating ? '/api/projects' : `/api/projects/${projectId}/json`, {
        method: creating ? 'POST' : 'PUT', headers: {'Content-Type': 'application/json'}, body: json
    });
    banner.hidden = true;
    saveWorked = true;
    if (creating) newTitle = saved.title;
    return {id: String(saved.id)};
};

let saver = null;
const leave = async to => {
    // Save first, and wait for it. If it can't save, the browser's own warning appears.
    if (canSave && gui().projectChanged) {
        saver?.();
        // Wait for the save to finish, plus a moment for a failed one to be noticed
        for (let i = 0; i < 100 && isSaving(); i++) await new Promise(r => setTimeout(r, 100));
        await new Promise(r => setTimeout(r, 200));
    }
    if (to === 'logout') {
        if (canSave && gui().projectChanged) {
            banner.textContent = "Your project couldn't be saved, so you're still signed in. Try Save Now first.";
            banner.hidden = false;
            return;
        }
        await call('/api/logout', {method: 'POST'});
        to = '/login';
    }
    location.href = to;
};

let props = {
    projectId: id ?? '0', // 0 is the editor's starter project
    projectTitle: project.title,
    projectHost: `${location.origin}/api/unused`,
    assetHost: `${location.origin}/assets`,
    basePath: '/',
    username: me.username,
    authorUsername: project.owner ?? me.username,
    authorThumbnailUrl: '/web/avatar.svg',
    accountMenuOptions: {
        canHaveSession: true, canLogout: true, avatarUrl: '/web/avatar.svg', myStuffUrl: '/', menuItems: []
    },
    canSave,
    canCreateNew: canSave,
    canEditTitle: canSave,
    // The File menu can open .sb3 files, so students don't get it: it would let them
    // load downloaded games. Teachers get it in their own projects.
    canManageFiles: canSave && me.role === 'teacher',
    userOwnsProject: canSave, // makes the editor ask before a file replaces the project
    canCreateCopy: false,
    canRemix: false,
    canShare: false,
    canUseCloud: false,
    enableCommunity: false,
    backpackVisible: false,
    showComingSoon: false,
    hideTutorialProjects: true,
    noBeforeUnloadHandler: !canSave,
    autoSaveIntervalSecs: AUTOSAVE_SECONDS,
    onSetProjectSaver: fn => (saver = fn),
    onClickLogo: () => leave('/'),
    onLogOut: () => leave('logout'),
    onUpdateProjectId: newId => {
        if (!canSave || !newId || String(newId) === id) return;
        if (String(newId) === '0') {
            id = null; // File > New: the starter project is loading and isn't saved yet
            return;
        }
        // A new project was just created. Reloading the page should reopen it.
        id = String(newId);
        history.replaceState(null, '', `/editor?id=${id}`);
        show({projectTitle: newTitle});
    },
    onUpdateProjectTitle: title => {
        show({projectTitle: title});
        if (!canSave || !id) return;
        call(`/api/projects/${id}/title`, {
            method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({title})
        }).catch(e => {
            if (!banner.hidden) return;
            banner.textContent = `The new title wasn't saved. ${e.message}`;
            banner.hidden = false;
        });
    },
    onUpdateProjectThumbnail: canSave ? (projectId, blob) =>
        call(`/api/projects/${projectId}/thumbnail`, {method: 'PUT', body: blob}).catch(() => {}) : undefined
};

const root = createStandaloneRoot(state, app);
const show = changes => {
    props = {...props, ...changes};
    document.title = `${props.projectTitle ?? 'New project'}${canSave ? '' : ` by ${project.owner}`}`;
    root.render(props);
};

// Loading a project goes through the same storage, pointed at this site.
storage.scratchStorage.webHelper.stores.unshift({
    types: ['Project'],
    get: asset => `${location.origin}/api/projects/${asset.assetId}/json`
});
show({});

if (canSave) {
    // If a new project's very first save fails, the editor doesn't try again by itself.
    setInterval(() => {
        if (loadingState() === 'SHOWING_WITHOUT_ID') state.dispatch({type: 'scratch-gui/project-state/START_CREATING_NEW'});
    }, AUTOSAVE_SECONDS * 1000);
    document.addEventListener('visibilitychange', () => document.hidden && saver?.());
}
document.addEventListener('click', e => {
    if (e.target.closest?.('a[href="/"]') && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        leave('/');
    }
}, true);
