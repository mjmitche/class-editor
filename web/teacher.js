import {api, card, dialog, el, header} from '/web/common.js';

const $ = s => document.querySelector(s);
let projects = [];
let students = [];

const drawProjects = () => {
    const cls = $('#class').value;
    const find = $('#find').value.trim().toLowerCase();
    const shown = projects.filter(p =>
        (!cls || (cls === 'mine' ? p.mine : p.className === cls.slice(1) && !p.mine)) &&
        ($('#deleted').checked || !p.deletedAt) &&
        `${p.owner}\n${p.title}`.toLowerCase().includes(find));
    $('#projects .grid').replaceChildren(...shown.map(p => card(p, {reload: load, mine: Boolean(p.mine), showOwner: true})));
    $('#no-projects').hidden = shown.length > 0;
};

const showPasswords = rows => {
    const text = rows.map(r => `${r.username}\t${r.password}`).join('\n');
    const note = el('span', {class: 'soft', role: 'status'});
    dialog(rows.length === 1 ? 'New password' : `${rows.length} new accounts`, [
        el('p', {}, "Print or copy this now. Passwords can't be shown again, only reset."),
        el('div', {class: 'scroll', style: 'max-height:45vh;overflow:auto;margin-bottom:14px'}, el('table', {},
            el('tr', {}, el('th', {}, 'Username'), el('th', {}, 'Password')),
            ...rows.map(r => el('tr', {}, el('td', {}, r.username), el('td', {}, el('code', {}, r.password)))))),
        el('div', {class: 'row'},
            el('button', {onclick: () => navigator.clipboard.writeText(text).then(
                () => (note.textContent = 'Copied'), () => (note.textContent = "Couldn't copy. Select the table instead."))}, 'Copy'),
            el('button', {onclick: () => print()}, 'Print'), note)
    ]);
};

const drawStudents = () => {
    $('#students tbody').replaceChildren(...students.map(s => {
        const patch = body => api(`/api/teacher/students/${s.id}`, {method: 'PATCH', body}).then(load);
        const classInput = el('input', {value: s.className, maxlength: 100});
        const confirmName = el('input', {autocomplete: 'off'});
        return el('tr', {},
            el('td', {}, s.username, s.disabled ? el('span', {class: 'soft'}, ' (sign-in off)') : null),
            el('td', {}, s.className), el('td', {}, String(s.projects)),
            el('td', {}, el('div', {class: 'row'},
                el('button', {class: 'small', onclick: () => dialog(`Reset password for ${s.username}?`,
                    [el('p', {}, 'This makes a new password and signs the student out everywhere. Work they have not saved yet could be lost.')],
                    [['Reset password', 'main', async () =>
                        showPasswords(await api(`/api/teacher/students/${s.id}/reset`, {method: 'POST'}))]])}, 'Reset password'),
                el('button', {class: 'small', onclick: () => dialog(`Change class for ${s.username}`,
                    [el('label', {}, 'Class', classInput)],
                    [['Save', 'main', () => patch({className: classInput.value})]])}, 'Change class'),
                el('button', {class: 'small', onclick: () => patch({disabled: !s.disabled}).catch(showError)},
                    s.disabled ? 'Turn sign-in on' : 'Turn sign-in off'),
                el('button', {class: 'small danger', onclick: () => dialog(`Delete ${s.username}?`, [
                    el('p', {}, `This permanently deletes the account and all of its projects, including older versions. It can't be undone.`),
                    el('label', {}, `Type ${s.username} to confirm`, confirmName)
                ], [['Delete forever', 'danger', async () => {
                    if (confirmName.value.trim() !== s.username) throw new Error("The username doesn't match.");
                    await api(`/api/teacher/students/${s.id}`, {method: 'DELETE'});
                    await load();
                }]])}, 'Delete'))));
    }));
    $('#students .scroll').hidden = !students.length;
    $('#no-students').hidden = students.length > 0;
};

const showError = e => {
    $('.error').hidden = false;
    $('.error').textContent = e.message;
};

const load = async () => {
    [projects, students] = await Promise.all([api('/api/teacher/projects'), api('/api/teacher/students')]);
    const was = $('#class').value;
    const classes = [...new Set(students.map(s => s.className))];
    $('#class').replaceChildren(el('option', {value: ''}, 'Everyone'),
        ...classes.map(c => el('option', {value: `=${c}`}, c)), el('option', {value: 'mine'}, 'My own projects'));
    $('#class').value = was;
    if ($('#class').selectedIndex < 0) $('#class').value = '';
    drawProjects();
    drawStudents();
};

for (const tab of document.querySelectorAll('[role=tab]')) {
    tab.addEventListener('click', () => {
        for (const t of document.querySelectorAll('[role=tab]')) {
            t.setAttribute('aria-selected', t === tab);
            document.getElementById(t.getAttribute('aria-controls')).hidden = t !== tab;
        }
    });
}
$('#class').addEventListener('change', drawProjects);
$('#deleted').addEventListener('change', drawProjects);
$('#find').addEventListener('input', drawProjects);
$('#add').addEventListener('click', () => {
    const className = el('input', {maxlength: 100, placeholder: 'Period 3'});
    const list = el('textarea', {rows: 10, spellcheck: 'false', autocapitalize: 'none'});
    dialog('Add students', [
        el('label', {}, 'Class or period', className),
        el('label', {}, 'Usernames, one per line', list),
        el('p', {class: 'soft'}, 'The site makes a password for each student. To choose one yourself, put it after a comma: username, password.')
    ], [['Create accounts', 'main', async () => {
        const made = await api('/api/teacher/students', {method: 'POST', body: {className: className.value, students: list.value}});
        await load();
        showPasswords(made);
    }]]);
});

try {
    await header();
    await load();
} catch (e) {
    showError(e);
}
