document.addEventListener('DOMContentLoaded', () => {
    const $ = id => document.getElementById(id);
    const landing = document.body.classList.contains('studio-home');
    const openChapters = Number(document.body.dataset.openChapters);
    const accountId = document.body.dataset.accountId;
    const deviceStorageKey = 'novelearn.studio.project.v2';
    const storageKey = accountId ? deviceStorageKey + '.account.' + accountId : deviceStorageKey;
    const demo = '# Твоя первая сцена\nlabel start:\n    scene cozy_room\n    show cat\n\n    cat "Начнём нашу историю?"\n\n    return';
    const chapters = [
        {title: 'Сцена', result: 'Имя и первая реплика'},
        {title: 'Выбор', result: 'Два пути для читателя'},
        {title: 'Условие', result: 'Разные последствия выбора'},
        {title: 'Сборка', result: 'Две пройденные концовки'},
    ];

    function sceneStarter(lesson, source) {
        const name = source.match(/^define cat = Character\("(?:[^"\\]|\\.)*"\)$/m)?.[0] ||
            'define cat = Character("Имя")';
        const firstReply = source.match(/^    cat[ \t]+"(?:[^"\\]|\\.)*"[ \t]*$/m)?.[0]?.trimEnd();
        const demoReply = lesson === '1.1' && firstReply === '    cat "Начнём нашу историю?"';
        const reply = firstReply && !demoReply ? firstReply : '    cat "фраза"';
        const intro = [name, '', 'label start:'];
        if (lesson === '1.1') return [...intro, reply, ''].join('\n');
        if (lesson === '1.2') return [...intro, '    # Фон комнаты', '    # Персонаж', reply, '    return'].join('\n');
        return [...intro, reply, '    return'].join('\n');
    }

    function refreshStarter(lesson, draft) {
        if (lesson !== '1.1' && lesson !== '1.3') return draft;
        const starter = sceneStarter(lesson, lesson === '1.3' ? draft.starter : '');
        if (starter === draft.starter) return draft;
        if (draft.source === draft.starter) return {starter, source: starter, complete: false};
        return {...draft, starter, complete: lesson === '1.1' && draft.complete};
    }

    const isFrame = frame => frame && typeof frame.text === 'string' && typeof frame.speaker === 'string';
    const isPreview = value => value && Array.isArray(value.frames) && value.frames.length && value.frames.every(isFrame) &&
        Array.isArray(value.choices) && value.choices.every(choice =>
            choice && typeof choice.text === 'string' && Array.isArray(choice.frames) &&
            choice.frames.length && choice.frames.every(isFrame));
    const steps = ['1.1','1.2','1.3','2.1','3.1','3.2','3.3','4.1'];
    const chapterEnds = [0, 3, 4, 7, 8];
    function parseJson(raw) {
        try {
            return JSON.parse(raw);
        } catch {
            return null;
        }
    }

    function cleanDrafts(saved) {
        return Object.fromEntries(steps.flatMap(lesson => {
            const draft = saved?.[lesson];
            return typeof draft?.source === 'string' && typeof draft?.starter === 'string' ?
                [[lesson, refreshStarter(lesson, draft)]] : [];
        }));
    }

    function accountSnapshot(value) {
        return {version: value?.version ?? 0, drafts: cleanDrafts(value?.drafts), savedAt: value?.saved_at ?? value?.savedAt};
    }

    function sameDraft(a, b) {
        if (!a || !b) return a === b;
        return a.source === b.source && a.starter === b.starter && Boolean(a.complete) === Boolean(b.complete);
    }

    function readLocal() {
        return parseJson(localStorage.getItem(storageKey));
    }

    function readDrafts() {
        const local = readLocal();
        return cleanDrafts(accountId && local?.base ? local.drafts : local);
    }

    let account = accountSnapshot(parseJson($('account-snapshot')?.textContent));
    let conflicts = [];
    let backups = [];
    let drafts = {...account.drafts};
    let legacySource = '';
    let flushLocal = () => true;

    function writeDrafts() {
        const value = accountId ? {base: account, drafts, conflicts, backups} : drafts;
        localStorage.setItem(storageKey, JSON.stringify(value));
    }

    function reconcile(local, remote) {
        const previous = local?.base ? accountSnapshot(local.base).drafts : null;
        const browser = cleanDrafts(previous ? local.drafts : local);
        const merged = {...remote.drafts};
        const legacyBackup = {};
        const pending = new Set(local?.conflicts || []);
        const collisions = [];
        const hasRemote = Object.keys(remote.drafts).length > 0;
        backups = Array.isArray(local?.backups) ? local.backups : [];

        for (const id of steps) {
            const ours = browser[id];
            const theirs = remote.drafts[id];
            if (!ours) continue;
            if (sameDraft(ours, theirs)) {
                merged[id] = ours;
            } else if (!previous) {
                if (!hasRemote) merged[id] = ours;
                else if (ours.source !== ours.starter || ours.complete) legacyBackup[id] = ours;
            } else if (!sameDraft(ours, previous[id])) {
                const pristine = !previous[id] && ours.source === ours.starter && !ours.complete;
                if (pristine && theirs) continue;
                merged[id] = ours;
                if (pending.has(id) || !sameDraft(theirs, previous[id])) collisions.push(id);
            }
        }
        if (Object.keys(legacyBackup).length) backups.push(legacyBackup);
        conflicts = collisions;
        account = remote;
        drafts = merged;
    }

    try {
        if (accountId) {
            reconcile(readLocal(), account);
            const current = new URL(location.href);
            if (current.searchParams.get('import') === 'guest') {
                if (!Object.keys(drafts).length) {
                    drafts = cleanDrafts(parseJson(localStorage.getItem(deviceStorageKey)));
                }
                current.searchParams.delete('import');
                history.replaceState(null, '', current);
            }
            writeDrafts();
        } else {
            drafts = readDrafts();
            const legacy = parseJson(localStorage.getItem('novelearn.studio.project.v1')) ||
                parseJson(localStorage.getItem('novelearn.studio.scene.v1'));
            if (typeof legacy?.source === 'string') legacySource = legacy.source;
        }
    } catch {
        if ($('save-status')) $('save-status').textContent = 'Не удалось открыть черновик';
    }

    const notice = $('account-sync');
    const changedAccount = new URLSearchParams(location.search).has('account-updated');

    function updateAccountNotice() {
        if (!notice) return;
        notice.hidden = !conflicts.length && !backups.length && !changedAccount;
        $('account-sync-message').textContent = conflicts.length
            ? 'В аккаунте есть правки к тем же заданиям. Выберите, какую версию оставить.'
            : changedAccount
                ? 'Загружена актуальная версия из аккаунта. Свои правки можно сохранить ещё раз.'
                : 'Можно скачать копию второго черновика.';
        $('keep-browser').hidden = !conflicts.length;
        $('use-account').hidden = !conflicts.length;
        const download = $('download-account-backup');
        download.hidden = !backups.length && !conflicts.length;
    }

    if (notice) {
        updateAccountNotice();
        if (changedAccount && !notice.hidden) notice.focus();
        $('download-account-backup').addEventListener('click', event => {
            const versions = [...backups];
            if (conflicts.length) versions.push(Object.fromEntries(conflicts.map(id => [id, drafts[id]])));
            const content = versions.map(version => Object.fromEntries(
                Object.entries(version).map(([id, entry]) => [id, entry.source])
            ));
            const url = URL.createObjectURL(new Blob([JSON.stringify(content, null, 2)], {type:'application/json'}));
            event.currentTarget.href = url;
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        });

        function chooseDraftVersion(useServer) {
            if (!flushLocal()) return;
            const previousDrafts = drafts;
            const previousConflicts = conflicts;
            const previousBackups = backups;
            try {
                const current = readDrafts();
                drafts = {...current, ...drafts};
                const alternative = useServer ? drafts : account.drafts;
                const backup = Object.fromEntries(conflicts.filter(id => alternative[id]).map(id => [id, alternative[id]]));
                if (Object.keys(backup).length) backups = [...backups, backup];
                if (useServer) {
                    for (const id of conflicts) {
                        if (account.drafts[id]) drafts[id] = account.drafts[id];
                        else delete drafts[id];
                    }
                }
                conflicts = [];
                writeDrafts();
                const currentUrl = new URL(location.href);
                currentUrl.searchParams.delete('account-updated');
                location.replace(currentUrl);
            } catch {
                drafts = previousDrafts;
                conflicts = previousConflicts;
                backups = previousBackups;
                $('account-sync-message').textContent = 'Не удалось сохранить выбор в браузере. Скачайте копию правок.';
            }
        }

        $('keep-browser').addEventListener('click', () => chooseDraftVersion(false));
        $('use-account').addEventListener('click', () => chooseDraftVersion(true));
    }

    const completedSteps = () => {
        const firstIncomplete = steps.findIndex(lesson => drafts[lesson]?.complete !== true);
        return firstIncomplete === -1 ? steps.length : firstIncomplete;
    };

    if ($('profile-project')) {
        if (Object.keys(drafts).length) {
            $('profile-project-empty').hidden = true;
            $('profile-project-existing').hidden = false;
            const done = completedSteps();
            const next = steps[Math.min(done, steps.length - 1)];
            const chapter = Number(next.split('.')[0]);
            const resume = new URL($('profile-resume').href);
            resume.searchParams.set('chapter', chapter);
            resume.searchParams.set('lesson', next);
            $('profile-resume').href = resume;
            $('profile-course-progress').textContent = done === steps.length ? 'Новелла готова' :
                'Глава ' + chapter + '. ' + chapters[chapter - 1].title + ' · Пройдено ' + done + ' из ' + steps.length;
            $('profile-course-progress').hidden = false;
            const status = $('profile-save-status');
            const localChanges = steps.some(id => !sameDraft(drafts[id], account.drafts[id]));
            const lastSave = account.savedAt && new Date(account.savedAt);
            if (conflicts.length) {
                status.textContent = 'Есть разные версии. Откройте студию, чтобы выбрать.';
            } else if (localChanges) {
                status.textContent = 'Есть правки в браузере';
            } else if (lastSave && Number.isFinite(lastSave.getTime())) {
                status.textContent = 'Сохранено в аккаунте · ' +
                    new Intl.DateTimeFormat('ru', {dateStyle: 'short', timeStyle: 'short'}).format(lastSave);
            } else {
                status.textContent = 'Сохранено в аккаунте';
            }
            status.hidden = false;
        }
        document.querySelectorAll('[data-profile-dialog]').forEach(button => {
            button.addEventListener('click', () => $(button.dataset.profileDialog).showModal());
        });
        document.querySelector('dialog[data-show-dialog]')?.showModal();
        return;
    }

    const studioUrl = new URL($('back-to-studio').href);
    const chapterUrl = (number, lesson) => {
        const url = new URL(studioUrl);
        url.searchParams.set('chapter', number);
        if (lesson) url.searchParams.set('lesson', lesson);
        return url;
    };
    const completedChapters = chapterEnds.findLastIndex(end => end <= completedSteps());
    const params = new URLSearchParams(location.search);
    const requested = Number(params.get('chapter'));
    const nextChapter = Math.min(completedChapters + 1, openChapters);
    const availableChapter = Number.isInteger(requested) && requested >= 1 && requested <= nextChapter;
    const fromTheory = params.get('from') === 'theory' && requested >= 1 && requested <= openChapters;
    const requestedStep = steps.indexOf(params.get('lesson'));
    const lockedStep = requested >= 1 && requested <= openChapters &&
        (!availableChapter || requestedStep > completedSteps());
    const chapter = landing ? 1 : !lockedStep && availableChapter ? requested : 0;
    const chapterStart = chapterEnds[chapter - 1];
    const chapterEnd = chapterEnds[chapter];
    const stepIndex = requestedStep >= chapterStart && requestedStep < chapterEnd &&
        requestedStep <= completedSteps() ? requestedStep :
        Math.max(chapterStart, Math.min(completedSteps(), chapterEnd - 1));
    const step = steps[stepIndex];
    if (!landing && chapter && (fromTheory || (requestedStep >= 0 && requestedStep !== stepIndex))) {
        const activeUrl = chapterUrl(chapter, step);
        activeUrl.hash = location.hash;
        history.replaceState(null, '', activeUrl);
    }
    const needsPaths = ['2.1', '3.1', '3.3', '4.1'].includes(step);
    const newDraft = !landing && chapter && !drafts[step];
    if (newDraft) {
        const previousSource = drafts[steps[stepIndex - 1]]?.source || '';
        const starter = chapter === 1 ? sceneStarter(step, previousSource) : previousSource;
        drafts[step] = {starter, source: starter, complete: false};
    }
    const draft = drafts[step];
    const lessonCompleted = () => draft?.complete === true;
    const resetSource = landing ? demo : draft?.starter;

    function showProgress() {
        const done = Math.min(completedSteps(), chapterEnd);
        $('progress').textContent = done === chapterEnd
            ? 'Глава пройдена'
            : 'Заданий пройдено: ' + (done - chapterStart) + ' из ' + (chapterEnd - chapterStart);
    }

    if (!landing) {
        if (!chapter) document.body.dataset.studyView = 'chapters';
        else document.body.dataset.studyView = 'lesson';

        document.querySelectorAll('[data-step]').forEach(row => {
            const id = row.dataset.step;
            const index = steps.indexOf(id);
            const number = Number(id[0]);
            const open = number <= openChapters;
            row.querySelector('.course-task-state').textContent = !open ? 'Закрыто' : index < completedSteps() ? 'Готово' :
                index === completedSteps() && drafts[id] ? 'В процессе' : 'Не начато';
            const link = row.querySelector('a');
            if (open && index <= completedSteps()) link.href = chapterUrl(number, id);
            else link.setAttribute('aria-disabled', 'true');
        });
        if (!chapter) {
            if (lockedStep) {
                const required = steps[completedSteps()];
                const target = steps[requestedStep] || steps[chapterEnds[requested - 1]];
                const label = id => document.querySelector('[data-step="' + id + '"] span').textContent;
                $('theory-locked-message').textContent = 'Чтобы открыть «' + label(target) +
                    '», сначала пройдите «' + label(required) + '».';
                $('theory-continue').href = chapterUrl(Number(required[0]), required);
                $('theory-locked').hidden = false;
            }
            if (legacySource && legacySource !== demo) {
                const download = $('download-legacy');
                download.href = URL.createObjectURL(new Blob([legacySource], {type: 'text/plain;charset=utf-8'}));
                download.hidden = false;
            }
            if (completedChapters >= openChapters && openChapters < chapters.length) {
                document.querySelector('.course-intro').textContent = 'Глава ' + openChapters + ' пройдена. Следующие главы пока закрыты.';
            } else if (completedSteps() === steps.length) {
                document.querySelector('.course-intro').textContent = 'Новелла готова';
            }
            return;
        }
        showProgress();
        document.querySelector('[data-lesson-guide="' + step + '"]').hidden = false;
    }

    if (landing) {
        chapters.forEach(({title, result}, index) => {
            const item = document.createElement('li');
            const number = index + 1;
            const name = document.createElement('strong');
            name.textContent = title;
            const order = document.createElement('span');
            order.className = 'chapter-order';
            order.textContent = String(number).padStart(2, '0');
            const description = document.createElement('span');
            description.className = 'muted chapter-result';
            description.textContent = result;
            item.append(order, name, description);

            const available = number <= nextChapter;
            const action = document.createElement(available ? 'a' : 'span');
            if (available) {
                action.href = chapterUrl(number);
                action.className = 'chapter-action';
                action.textContent = index < completedChapters ? 'Повторить' : 'Открыть главу';
            } else {
                action.textContent = 'Закрыта';
                action.className = 'muted';
            }
            item.append(action);
            $('chapter-list').append(item);
        });
    }

    if (landing) {
        const resume = $('resume-project');
        resume.href = chapterUrl(nextChapter);
        if (completedChapters >= openChapters) {
            $('resume-title').textContent = openChapters === chapters.length ? 'Твоя новелла готова' : 'Глава ' + openChapters + ' пройдена';
            resume.textContent = 'Открыть проект';
        } else if (drafts['1.1'] || legacySource) {
            $('resume-title').textContent = 'Продолжите в главе → ' + chapters[nextChapter - 1].title;
            resume.textContent = 'Продолжить новеллу';
        }
    } else {
        $('project-overview').hidden = true;
        $('chapter-work').hidden = false;
        $('project-name').hidden = false;
        $('page-title').textContent = 'Глава ' + chapter + '. ' + chapters[chapter - 1].title;
        $('chapter-number').textContent = 'Глава ' + chapter;
        const currentTask = document.querySelector('[data-step="' + step + '"] span').textContent;
        $('chapter-subtitle').textContent = step === '1.1' ?
            '1.1 Реплика. Дай персонажу имя и одну реплику.' : currentTask;
        document.title = $('page-title').textContent + ' | NoveLearn';
    }

    CodeMirror.defineMode('studio-scene', () => ({
        token(stream) {
            if (stream.eatSpace()) return null;
            if (stream.match(/^#.*/)) return 'comment';
            if (stream.match(/^"(?:[^"\\]|\\.)*"/)) return 'string';
            if (stream.match(/^(?:define|default|Character|label|scene|show|hide|menu|if|else|jump|return|True|False)\b/)) return 'keyword';
            stream.next();
            return null;
        },
    }));

    const editor = CodeMirror.fromTextArea($('source'), {
        mode: 'studio-scene', lineNumbers: true, indentUnit: 4, tabSize: 4,
        lineWrapping: true,
        extraKeys: {
            Tab: cm => cm.somethingSelected() ? cm.indentSelection('add') : cm.replaceSelection('    '),
            'Shift-Tab': 'indentLess',
        },
    });
    editor.getInputField().setAttribute('aria-label', 'Код новеллы');
    editor.setValue(landing ? demo : draft.source);

    let revision = 0;
    let saveTimer;
    let dirty = false;
    let checked = null;
    let checkedRequirements = null;
    let playing = null;
    let errorLine = null;
    let toastTimer;
    let frameIndex = 0;
    let selectedChoice = null;
    let finished = false;
    const pathsPlayed = new Set();
    let scenePlayed = false;
    const tabLayout = matchMedia('(width < 1024px)');
    const tabs = Array.from(document.querySelectorAll('[data-tab]'));
    const criteria = Array.from(document.querySelectorAll('[data-lesson-criteria="' + step + '"]'));
    if (!landing) {
        if (!criteria.length) criteria.push(document.querySelector('[data-criterion="task"]'));
        criteria.forEach(item => { item.hidden = false; });
        criteria.push(document.querySelector('[data-criterion="preview"]'));
        $('preview-criterion').textContent = needsPaths ? 'Посмотрены оба варианта' : step === '3.2' ? 'Значение показано в превью' : 'Сцена просмотрена';
    }

    function feedback(title, message, kind = '') {
        $('feedback-panel').hidden = !title;
        $('feedback-panel').className = 'feedback ' + kind;
        $('feedback-title').textContent = title;
        $('feedback-text').textContent = message;
        $('error-line').hidden = errorLine === null;
    }

    function showSavedStatus() {
        const status = 'Сохранено в браузере';
        $('save-status').textContent = status;
        const autosave = $('autosave');
        autosave.classList.add('saved-note');
        autosave.textContent = !accountId && draft.source !== draft.starter ? status : '';
    }

    function save() {
        clearTimeout(saveTimer);
        if (!dirty) return true;
        try {
            drafts = {...readDrafts(), [step]: draft};
            writeDrafts();
            dirty = false;
            showSavedStatus();
            return true;
        } catch {
            $('save-status').textContent = 'Не удалось сохранить';
            $('autosave').classList.remove('saved-note');
            $('autosave').textContent = 'Скопируйте код перед выходом.';
            return false;
        }
    }

    flushLocal = save;

    function clearError() {
        if (errorLine !== null) {
            editor.removeLineClass(errorLine, 'background', 'studio-error-line');
            errorLine = null;
        }
        if (!landing) {
            clearTimeout(toastTimer);
            $('diagnostics-toast').hidden = true;
            $('diagnostics-toast').textContent = '';
            $('diagnostics-list').replaceChildren();
            $('diagnostics-empty').hidden = false;
            $('diagnostics-note').hidden = true;
            $('diagnostics-title').textContent = 'Ошибки';
            $('all-errors').hidden = true;
            $('error-help').hidden = true;
            $('tab-errors').textContent = 'Ошибки';
        }
    }

    function goToError(line) {
        selectTab('code');
        editor.focus();
        editor.setCursor(Math.min(editor.lineCount(), line) - 1, 0);
    }

    function helpLink(title) {
        const url = new URL($('error-help').href);
        url.searchParams.set('q', title);
        return url.href;
    }

    function showErrors(errors, incomplete) {
        const first = errors[0];
        const note = incomplete ? 'Остальной код не удалось проверить надёжно. Исправьте ошибки и повторите проверку.' : '';
        errorLine = Math.min(editor.lineCount(), first.line) - 1;
        editor.addLineClass(errorLine, 'background', 'studio-error-line');
        feedback('Строка ' + first.line + '. ' + first.title, [first.hint, note].filter(Boolean).join(' '), 'error');
        if (landing) return;

        const count = 'Ошибок: ' + errors.length;
        $('tab-errors').textContent = 'Ошибки · ' + errors.length;
        $('diagnostics-title').textContent = count;
        $('diagnostics-note').textContent = note;
        $('diagnostics-note').hidden = !note;
        $('diagnostics-empty').hidden = true;
        $('all-errors').hidden = errors.length < 2;
        $('all-errors').textContent = 'Все ошибки (' + errors.length + ')';
        $('error-help').hidden = !first.has_help;
        if (first.has_help) $('error-help').href = helpLink(first.title);

        $('diagnostics-list').replaceChildren(...errors.map(error => {
            const item = document.createElement('li');
            const title = document.createElement('h3');
            title.textContent = 'Строка ' + error.line + '. ' + error.title;
            const hint = document.createElement('p');
            hint.textContent = error.hint;
            const links = document.createElement('div');
            links.className = 'feedback-links';
            const jump = document.createElement('button');
            jump.type = 'button';
            jump.className = 'text-button';
            jump.textContent = 'К строке';
            jump.addEventListener('click', () => goToError(error.line));
            links.append(jump);
            if (error.has_help) {
                const help = document.createElement('a');
                help.className = 'text-button';
                help.textContent = 'Открыть в разборе';
                help.href = helpLink(error.title);
                links.append(help);
            }
            item.append(title, hint, links);
            return item;
        }));
        const toast = $('diagnostics-toast');
        toast.hidden = false;
        toast.textContent = count;
        toastTimer = setTimeout(() => { toast.hidden = true; }, 2500);
    }

    function updateComplete() {
        if (landing) return;
        const seen = needsPaths ? pathsPlayed.size >= 2 : scenePlayed;
        const alreadyDone = lessonCompleted();
        document.querySelector('.chapter-status').hidden = !alreadyDone && !checked && !checkedRequirements;
        const next = steps[stepIndex + 1];
        const canContinue = alreadyDone && next && Number(next[0]) <= openChapters;
        $('complete').disabled = !alreadyDone;
        $('next-chapter').hidden = !canContinue;
        $('next-chapter').textContent = stepIndex + 1 === chapterEnd ? 'Следующая глава →' : 'Следующее задание →';
        $('complete').classList.toggle('primary', !canContinue);
        $('complete').classList.toggle('secondary', Boolean(canContinue));
        const requirements = {...checkedRequirements, task: checked?.chapter_complete, preview: checked?.chapter_complete && seen};
        criteria.forEach(item => {
            const done = alreadyDone || Boolean(requirements[item.dataset.criterion]);
            item.classList.toggle('done', done);
            item.querySelector('span').textContent = done ? '✓' : '○';
            item.setAttribute('aria-label', item.querySelector('p').textContent + (done ? '. Выполнено.' : '. Не выполнено.'));
        });
        $('completion-hint').textContent = alreadyDone ? 'Задание засчитано.' :
            !checked ? (checkedRequirements ? 'Исправьте ошибку в коде.' : 'Сначала проверьте код.') :
            !checked.chapter_complete ? '' :
            !seen ? (!needsPaths ? (step === '3.2' ? 'Дойдите до реплики со значением.' : 'Досмотрите сцену в превью.') :
                'Пройдено вариантов: ' + pathsPlayed.size + ' из 2.') : '';
    }

    function setPreviewEnabled(enabled) {
        $('run').disabled = !enabled;
    }

    function resetFeedback() {
        $('reset-code').disabled = editor.getValue() === resetSource;
        feedback('', '');
    }

    editor.on('change', () => {
        showAudioNotice(false);
        if (!landing) {
            draft.source = editor.getValue();
            draft.complete = false;
            showProgress();
        }
        revision++;
        checked = null;
        checkedRequirements = null;
        scenePlayed = false;
        pathsPlayed.clear();
        clearError();
        updateComplete();
        setPreviewEnabled(false);
        resetFeedback();
        if (playing) $('preview-status').textContent = 'Последняя рабочая версия';
        if (landing) return;
        $('account-save-result').textContent = '';
        dirty = true;
        $('autosave').classList.remove('saved-note');
        $('autosave').textContent = 'Сохранение…';
        clearTimeout(saveTimer);
        saveTimer = setTimeout(save, 500);
    });

    function csrfToken() {
        const cookie = document.cookie.split('; ').find(value => value.startsWith('csrftoken='));
        return cookie ? decodeURIComponent(cookie.slice(10)) : '';
    }

    document.querySelectorAll('[data-save-guest]').forEach(link => {
        const login = new URL(link.href);
        const destination = chapterUrl(chapter, step);
        destination.searchParams.set('import', 'guest');
        login.searchParams.set('next', destination.pathname + destination.search);
        link.href = login.href;
    });
    const saveButtons = Array.from(document.querySelectorAll('[data-account-save]'));
    saveButtons.forEach(button => { button.disabled = Boolean(conflicts.length); });
    function reportAccountSave(message) {
        $('save-status').textContent = message;
        $('account-save-result').textContent = message;
    }

    async function saveToAccount() {
        const version = revision;
        if (conflicts.length || !save()) return;
        saveButtons.forEach(button => { button.disabled = true; });
        reportAccountSave('Сохраняем в аккаунт…');
        try {
            const project = Object.fromEntries(Object.entries({...drafts, ...readDrafts(), [step]: draft}).map(([id, entry]) =>
                [id, {source: entry.source, starter: entry.starter, complete: entry.complete}]));
            const response = await fetch($('chapter-work').dataset.saveUrl, {
                method: 'POST',
                headers: {'Content-Type': 'application/json', 'X-CSRFToken': csrfToken()},
                body: JSON.stringify({version: account.version, drafts: project}),
            });
            const result = await response.json();
            if (response.status === 409) {
                if (!save()) return;
                const currentUrl = new URL(location.href);
                currentUrl.searchParams.set('account-updated', '1');
                location.replace(currentUrl);
                return;
            }
            if (response.ok) {
                account = accountSnapshot(result);
                writeDrafts();
            }
            reportAccountSave(!response.ok ? result.error || 'Не удалось сохранить в аккаунт' :
                version === revision ? 'Сохранено в аккаунте' : 'Последние правки сохранены в браузере');
        } catch {
            reportAccountSave('Не удалось сохранить в аккаунт');
        } finally {
            saveButtons.forEach(button => { button.disabled = false; });
        }
    }

    saveButtons.forEach(button => button.addEventListener('click', saveToAccount));

    const phone = matchMedia('(max-width: 700px)');
    const checkLabel = () => landing ? (phone.matches ? 'Запустить демо' : 'Начать сцену') : 'Проверить';
    const showAudioNotice = active => {
        $('audio-notice').hidden = !active;
        $('preview-audio-notice').hidden = !active;
    };
    if (landing) {
        $('check').textContent = checkLabel();
        $('demo-toggle').addEventListener('click', () => {
            const open = document.body.classList.toggle('demo-editor-open');
            $('demo-toggle').setAttribute('aria-expanded', String(open));
            $('demo-toggle').textContent = open ? 'Свернуть редактор' : 'Изменить демо';
            if (open) editor.refresh();
        });
        phone.addEventListener('change', () => {
            if (!$('check').disabled) $('check').textContent = checkLabel();
            editor.refresh();
        });
    }

    $('check').addEventListener('click', async () => {
        const version = revision;
        const token = csrfToken();
        clearError();
        showAudioNotice(false);
        checked = null;
        checkedRequirements = null;
        scenePlayed = false;
        pathsPlayed.clear();
        updateComplete();
        $('check').disabled = true;
        setPreviewEnabled(false);
        $('check').textContent = 'Проверка…';
        feedback('Проверка идёт', 'Проверяем команды и отступы.', 'checking');
        try {
            const response = await fetch($('chapter-work').dataset.checkUrl, {
                method: 'POST',
                headers: {'Content-Type': 'application/json', 'X-CSRFToken': token},
                body: JSON.stringify({source: editor.getValue(), chapter}),
            });
            const result = await response.json();
            if (revision !== version) return;
            if (!response.ok) {
                feedback('Проверка не выполнена', result.error || 'Попробуйте ещё раз.', 'error');
                return;
            }
            if (!landing) {
                checkedRequirements = result.lesson_requirements?.[step] || {};
                if (lessonCompleted() && !(result.ok && result.lessons?.[step])) {
                    draft.complete = false;
                    dirty = true;
                    save();
                    showProgress();
                }
                updateComplete();
            }
            showAudioNotice(Boolean(result.silent_audio));
            if (!result.ok) {
                showErrors(result.errors, result.incomplete);
                return;
            }
            if (!landing) result.chapter_complete = Boolean(result.lessons?.[step]);
            checked = result;
            setPreviewEnabled(true);
            updateComplete();
            if (landing) {
                feedback('', '');
                playChecked();
                if (phone.matches) $('preview-panel').scrollIntoView({block: 'nearest'});
                return;
            }
            if (lessonCompleted()) {
                feedback('Код проверен', 'Задание уже засчитано.', 'success');
            } else if (result.chapter_complete) {
                feedback('Сцена готова к запуску', 'Нажмите «Запустить превью», чтобы увидеть сцену.', 'success');
            } else {
                const details = {
                    '1.1': result.task.name ? 'Напиши свою реплику кота.' :
                        result.task.line ? 'Укажи имя кота.' : 'Укажи имя кота и напиши свою реплику.',
                    '1.2': 'В реплике пока нет комнаты с котом. Проверь команды перед ней.',
                    '1.3': checkedRequirements.cat ? 'Добавь другую реплику кота в этой же комнате.' :
                        'Восстанови фон комнаты и покажи кота перед первой репликой.',
                };
                feedback('Проверь условие задания', details[step] || document.querySelector('[data-practice="' + step + '"]').dataset.practiceText);
            }
        } catch {
            if (revision === version) feedback('Проверка недоступна', 'Попробуйте ещё раз.', 'error');
        } finally {
            $('check').disabled = false;
            $('check').textContent = checkLabel();
        }
    });

    function selectTab(name) {
        document.querySelector('.workspace').dataset.active = name;
        tabs.forEach(tab => {
            const active = tab.dataset.tab === name;
            tab.setAttribute('aria-selected', String(active));
            tab.tabIndex = active ? 0 : -1;
        });
        if (name === 'code') editor.refresh();
    }

    function frames() {
        return selectedChoice === null ? playing.frames : playing.choices[selectedChoice].frames;
    }

    function recordPath(scene, choice) {
        if (scene !== checked || !scene.choices?.[choice] || !needsPaths) return;
        pathsPlayed.add(choice);
        if (pathsPlayed.size === 2 && checked.chapter_complete && saveStep()) {
            feedback('Оба пути проверены', 'Задание засчитано.', 'success');
        }
        updateComplete();
        $('preview-status').textContent = 'Проверено путей: ' + pathsPlayed.size + ' из 2';
    }

    function recordScene(scene) {
        if (landing || needsPaths || scene !== checked || scenePlayed) return;
        scenePlayed = true;
        if (checked.chapter_complete && saveStep()) {
            const chapterDone = stepIndex + 1 === chapterEnd;
            feedback(chapterDone ? 'Глава пройдена' : 'Задание засчитано', '', 'success');
        }
        updateComplete();
    }

    function renderFrame() {
        const frame = frames()[frameIndex];
        const stage = $('stage');
        const background = frame.background === 'cozy_room' ? stage.dataset.room : frame.background === 'street' ? stage.dataset.street : '';
        const art = $('scene-art');
        art.style.backgroundImage = background ? 'url("' + background + '")' : 'none';
        art.classList.toggle('room-art', frame.background === 'cozy_room');
        art.classList.toggle('room-without-cat', frame.background === 'cozy_room' && frame.character !== 'cat');
        if ($('preview-placeholder')) $('preview-placeholder').hidden = true;
        $('dialog').hidden = false;
        $('speaker').textContent = frame.speaker;
        $('speaker').hidden = !frame.speaker;
        $('line').textContent = frame.menu_prompt ? 'Выберите действие' : frame.text;
        $('choices').replaceChildren();
        $('dialog').scrollTop = 0;
        $('preview-status').textContent = playing === checked ? 'Превью новеллы' : 'Последняя рабочая версия';
        if (step === '3.2' && frame.substituted_value) recordScene(playing);
        const atEnd = frameIndex === frames().length - 1;
        if (atEnd) {
            if (selectedChoice === null && step !== '3.2') recordScene(playing);
            else recordPath(playing, selectedChoice);
        }

        if (atEnd && selectedChoice === null && playing.choices?.length) {
            $('next').hidden = true;
            playing.choices.forEach((choice, index) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'secondary';
                button.textContent = choice.text;
                button.addEventListener('click', () => {
                    selectedChoice = index;
                    frameIndex = 0;
                    renderFrame();
                });
                $('choices').append(button);
            });
            return;
        }

        finished = atEnd;
        $('next').hidden = false;
        $('next').textContent = finished ? 'Начать сначала' : 'Дальше →';
    }

    function startPreview() {
        frameIndex = 0;
        selectedChoice = null;
        renderFrame();
    }

    function rememberPreview(scene) {
        if (landing) return;
        draft.preview = {frames: scene.frames, choices: scene.choices || []};
        dirty = true;
        save();
    }

    function playChecked() {
        if (!checked) return;
        playing = checked;
        startPreview();
        rememberPreview(playing);
        if (!landing && tabLayout.matches) {
            selectTab('preview');
            $('preview-panel').scrollIntoView({block: 'nearest'});
        }
    }

    $('run').addEventListener('click', playChecked);
    $('next').addEventListener('click', () => {
        if (finished) startPreview();
        else {
            frameIndex++;
            renderFrame();
        }
    });

    function saveStep() {
        if (lessonCompleted()) return true;
        draft.complete = true;
        dirty = true;
        if (save()) {
            showProgress();
            return true;
        }
        draft.complete = false;
        return false;
    }

    function finishChapter(destination) {
        if (lessonCompleted() && save()) location.assign(destination);
    }

    $('complete')?.addEventListener('click', () => finishChapter(studioUrl));
    $('next-chapter')?.addEventListener('click', () => {
        const next = steps[stepIndex + 1];
        if (next && Number(next[0]) <= openChapters) finishChapter(chapterUrl(Number(next[0]), next));
    });

    $('reset-code').addEventListener('click', () => {
        $('reset-dialog').returnValue = 'cancel';
        $('reset-dialog').showModal();
    });

    function showDemo() {
        playing = {
            frames: [{background: 'cozy_room', character: 'cat', speaker: 'Кот', text: 'Начнём нашу историю?'}],
        };
        startPreview();
        $('preview-status').textContent = 'Пример в браузере';
        $('next').hidden = true;
    }

    $('reset-dialog').addEventListener('close', () => {
        if ($('reset-dialog').returnValue !== 'reset') return;
        playing = null;
        editor.setValue(resetSource);
        if (landing) {
            showDemo();
        } else {
            draft.preview = null;
            $('dialog').hidden = true;
            $('preview-placeholder').hidden = false;
            $('scene-art').style.removeProperty('background-image');
            $('scene-art').classList.remove('room-art', 'room-without-cat');
            $('preview-status').textContent = 'Превью не запущено';
            if (save()) feedback('Код восстановлен', 'Проверьте его перед запуском.');
        }
        editor.focus();
    });

    $('error-line').addEventListener('click', () => {
        if (errorLine !== null) goToError(errorLine + 1);
    });
    $('all-errors')?.addEventListener('click', () => {
        selectTab('errors');
        $('diagnostics-title').focus({preventScroll: true});
    });

    document.querySelector('.mobile-back-to-code')?.addEventListener('click', () => {
        selectTab('code');
        $('tab-code').focus();
    });

    tabLayout.addEventListener('change', () => {
        if (!tabLayout.matches || $('tab-code').getAttribute('aria-selected') === 'true') editor.refresh();
    });

    tabs.forEach((tab, index) => {
        tab.addEventListener('click', () => selectTab(tab.dataset.tab));
        tab.addEventListener('keydown', event => {
            if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
            event.preventDefault();
            const offset = event.key === 'ArrowRight' ? 1 : -1;
            const next = tabs[(index + offset + tabs.length) % tabs.length];
            selectTab(next.dataset.tab);
            next.focus();
        });
    });
    resetFeedback();
    updateComplete();
    if (landing) {
        showDemo();

        const startLinks = [$('resume-project'), ...$('chapter-list').querySelectorAll('a')];
        startLinks.forEach(link => link.addEventListener('click', () => {
            const source = editor.getValue();
            if (legacySource || source === demo || source.length > 20000) return;
            try {
                const saved = readDrafts();
                if (!saved['1.1']) {
                    saved['1.1'] = {source: sceneStarter('1.1', source), starter: sceneStarter('1.1', ''), complete: false};
                    drafts = saved;
                    writeDrafts();
                }
            } catch {
                // Chapter one remains available if browser storage is blocked.
            }
        }));
        return;
    }

    if (newDraft) {
        dirty = true;
        save();
    } else {
        showSavedStatus();
    }
    if (isPreview(draft.preview)) {
        playing = draft.preview;
        startPreview();
    }

    window.addEventListener('pagehide', save);
    window.addEventListener('pageshow', event => {
        if (event.persisted) location.reload();
    });
    $('back-to-studio').addEventListener('click', event => {
        if (!save()) event.preventDefault();
    });
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') save();
    });
});
