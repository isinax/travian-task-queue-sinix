// ==UserScript==
// @name         Travian Task Queue — Sinix Edition
// @namespace    https://sinix.records/
// @version      2.8.9
// @updateURL    https://raw.githubusercontent.com/isinax/travian-task-queue-sinix/main/Travian_Task_Queue_Sinix_Edition.user.js
// @downloadURL  https://raw.githubusercontent.com/isinax/travian-task-queue-sinix/main/Travian_Task_Queue_Sinix_Edition.user.js
// @description  Level-targeted building upgrades and resource-aware troop-training task queue for Travian Legends.
// @author       Sinix
// @match        https://*.travian.com/*
// @include      https://*.travian.*/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @run-at       document-end
// ==/UserScript==

(function () {
    'use strict';

    const VERSION = '2.8.9';
    const HOST = location.hostname;
    const PREFIX = 'TTQ_SINA_240_' + HOST + '_'; // Keep existing task storage so queued tasks survive the update.
    const TASKS_KEY = PREFIX + 'TASKS';
    const LOCK_KEY = PREFIX + 'EXEC_LOCK';
    const TAB_KEY = 'TTQ_SINA_TAB_ID';
    const CHECK_MS = 5000;
    const SETTINGS_KEY = PREFIX + 'SETTINGS';
    const NEXT_RELOAD_KEY = 'TTQ_SINIX_NEXT_RELOAD_' + HOST;
    const VILLAGE_WAKE_TIMER_KEY = '__TTQ_VILLAGE_WAKE_TIMER';
    const DEFAULT_SETTINGS = { refreshMode: 'random', taskOrderMode: 'manual', fixedReloadSeconds: 60, minReloadSeconds: 45, maxReloadSeconds: 90, theme: 'travian', opacity: 96, panelWidth: 310, panelX: null, panelY: 90 };
    let settings = loadSettings();
    let nextReloadAt = Number(sessionStorage.getItem(NEXT_RELOAD_KEY) || 0);

    const tabId = sessionStorage.getItem(TAB_KEY) || (
        'tab-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
    );
    sessionStorage.setItem(TAB_KEY, tabId);

    let panel, statusNode, taskManagerWrap = null;
    let apiHookInstalled = false;
    let pendingApiTimer = null;

    function storageGet(key, fallback) {
        try {
            if (typeof GM_getValue === 'function') {
                const value = GM_getValue(key, fallback);
                return value === undefined || value === null ? fallback : value;
            }
        } catch (e) {}
        try {
            const raw = localStorage.getItem(key);
            return raw === null ? fallback : JSON.parse(raw);
        } catch (e) {
            return fallback;
        }
    }

    function storageSet(key, value) {
        try {
            if (typeof GM_setValue === 'function') {
                GM_setValue(key, value);
                return;
            }
        } catch (e) {}
        try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
    }

    function loadSettings() {
        const saved = storageGet(SETTINGS_KEY, {});
        const merged = { ...DEFAULT_SETTINGS, ...(saved && typeof saved === 'object' ? saved : {}) };
        // Migrate settings saved by v2.6.0 and sanitize values from older builds.
        if (!saved.refreshMode && saved.randomReload !== undefined) merged.refreshMode = saved.randomReload ? 'random' : 'fixed';
        if (!['random', 'fixed', 'off', 'smart'].includes(merged.refreshMode)) merged.refreshMode = DEFAULT_SETTINGS.refreshMode;
        if (!['manual', 'resources'].includes(merged.taskOrderMode)) merged.taskOrderMode = DEFAULT_SETTINGS.taskOrderMode;
        return merged;
    }

    function saveSettings(next) {
        settings = { ...settings, ...next };
        storageSet(SETTINGS_KEY, settings);
        if (['random', 'fixed'].includes(settings.refreshMode) && settings.taskOrderMode !== 'resources') {
            nextReloadAt = Date.now() + randomReloadInterval();
            sessionStorage.setItem(NEXT_RELOAD_KEY, String(nextReloadAt));
        } else {
            nextReloadAt = 0;
            sessionStorage.removeItem(NEXT_RELOAD_KEY);
        }
        if (window.__TTQ_RESOURCE_REFRESH_TIMER) { clearTimeout(window.__TTQ_RESOURCE_REFRESH_TIMER); window.__TTQ_RESOURCE_REFRESH_TIMER = null; }
        if (settings.refreshMode === 'off' && window[VILLAGE_WAKE_TIMER_KEY]) { clearTimeout(window[VILLAGE_WAKE_TIMER_KEY]); window[VILLAGE_WAKE_TIMER_KEY] = null; }
        if (settings.refreshMode === 'off') storageSet(NAV_LOCK_KEY, null);
        if (settings.refreshMode === 'off' && window.__TTQ_AUTO_RELOAD_TIMER) { clearTimeout(window.__TTQ_AUTO_RELOAD_TIMER); window.__TTQ_AUTO_RELOAD_TIMER = null; }
        renderTasks();
        setStatus('Settings saved.');
    }

    function refreshModeLabel(mode) {
        return ({ random: 'Random interval', fixed: 'Fixed interval', off: 'Disabled', smart: 'Smart Mode (no reload; controlled task navigation)' })[mode] || 'Random interval';
    }

    function randomReloadInterval() {
        const min = Math.max(10, Math.min(86400, Number(settings.minReloadSeconds) || 45));
        const max = Math.max(min, Math.min(86400, Number(settings.maxReloadSeconds) || min));
        const fixed = Math.max(10, Math.min(86400, Number(settings.fixedReloadSeconds) || 60));
        const seconds = settings.refreshMode === 'fixed' ? fixed : min + Math.random() * (max - min);
        return Math.round(seconds * 1000);
    }

    function maybeWaitReload(delayBeforeReload) {
        if (settings.refreshMode === 'off' || settings.refreshMode === 'smart') {
            nextReloadAt = 0;
            try { sessionStorage.removeItem(NEXT_RELOAD_KEY); } catch (e) {}
            if (window.__TTQ_RESOURCE_REFRESH_TIMER) { clearTimeout(window.__TTQ_RESOURCE_REFRESH_TIMER); window.__TTQ_RESOURCE_REFRESH_TIMER = null; }
            if (window[VILLAGE_WAKE_TIMER_KEY]) { clearTimeout(window[VILLAGE_WAKE_TIMER_KEY]); window[VILLAGE_WAKE_TIMER_KEY] = null; }
            if (window.__TTQ_AUTO_RELOAD_TIMER) { clearTimeout(window.__TTQ_AUTO_RELOAD_TIMER); window.__TTQ_AUTO_RELOAD_TIMER = null; }
            return;
        }
        const now = Date.now();
        if (!nextReloadAt) {
            nextReloadAt = now + randomReloadInterval();
            sessionStorage.setItem(NEXT_RELOAD_KEY, String(nextReloadAt));
            return;
        }
        if (now >= nextReloadAt) {
            nextReloadAt = now + randomReloadInterval();
            sessionStorage.setItem(NEXT_RELOAD_KEY, String(nextReloadAt));
            setStatus('Waiting period reached. Refreshing…');
            if (window.__TTQ_AUTO_RELOAD_TIMER) clearTimeout(window.__TTQ_AUTO_RELOAD_TIMER);
            window.__TTQ_AUTO_RELOAD_TIMER = setTimeout(() => {
                window.__TTQ_AUTO_RELOAD_TIMER = null;
                if (settings.refreshMode === 'random' || settings.refreshMode === 'fixed') location.reload();
            }, delayBeforeReload || 1200);
        }
    }

    function openSettingsDialog() {
        if (document.getElementById('ttq-sina-dialog')) return;
        const wrap = document.createElement('div');
        wrap.id = 'ttq-sina-dialog';
        const card = document.createElement('div');
        card.className = 'ttq-card';
        card.innerHTML = `
            <strong>Travian Task Queue <small>Sinix Edition</small></strong>
            <hr><h4>Task execution order</h4>
            <label>Choose how tasks are selected</label>
            <select class="ttq-order-mode"><option value="manual">Manual priority (my row order)</option><option value="resources">Resource priority (choose an affordable task)</option></select>
            <small>Manual mode follows your row order. Resource mode ignores manual ordering and ranks affordable tasks by resource pressure. Resource mode also estimates when missing resources will be produced and refreshes near that time. Each village is evaluated separately.</small>
            <h4>Automatic refresh</h4>
            <label>Refresh mode</label>
            <select class="ttq-refresh-mode"><option value="random">Random interval</option><option value="fixed">Fixed interval</option><option value="off">Disabled</option><option value="smart">Smart Mode</option></select>
            <small class="ttq-refresh-current" style="display:block;margin:4px 0 8px;font-weight:bold"></small>
            <label>Fixed interval (seconds)</label><input class="ttq-fixed" type="number" min="10" max="86400">
            <label>Random minimum (seconds)</label><input class="ttq-minsec" type="number" min="10" max="86400">
            <label>Random maximum (seconds)</label><input class="ttq-maxsec" type="number" min="10" max="86400">
            <small>Resource Priority estimates readiness separately for each village. Disabled stops automatic reloads and automatic task navigation. Smart Mode stops reloads and permits one controlled navigation at a time. The scheduler waits for the destination before considering another task.</small>
            <hr><h4>Panel appearance</h4>
            <label>Theme</label><select class="ttq-theme"><option value="travian">Travian</option><option value="dark">Dark</option><option value="light">Light</option><option value="forest">Forest</option></select>
            <label>Panel opacity: <span class="ttq-opacity-value"></span>%</label><input class="ttq-opacity" type="range" min="60" max="100">
            <label>Panel width: <span class="ttq-width-value"></span> px</label><input class="ttq-width" type="range" min="260" max="520" step="10">
            <div><button type="button" class="ttq-save">Save</button><button type="button" class="ttq-cancel">Cancel</button></div>`;
        wrap.appendChild(card); document.body.appendChild(wrap);
        const refreshSelect = card.querySelector('.ttq-refresh-mode');
        refreshSelect.value = settings.refreshMode;
        // Set the selected option explicitly and show the persisted value clearly.
        Array.from(refreshSelect.options).forEach(option => { option.selected = option.value === settings.refreshMode; });
        const refreshCurrent = card.querySelector('.ttq-refresh-current');
        const updateRefreshCurrent = () => { refreshCurrent.textContent = 'Current setting: ' + refreshModeLabel(refreshSelect.value); };
        refreshSelect.addEventListener('change', updateRefreshCurrent);
        updateRefreshCurrent();
        card.querySelector('.ttq-order-mode').value = settings.taskOrderMode || 'manual';
        card.querySelector('.ttq-fixed').value = settings.fixedReloadSeconds;
        card.querySelector('.ttq-minsec').value = settings.minReloadSeconds;
        card.querySelector('.ttq-maxsec').value = settings.maxReloadSeconds;
        card.querySelector('.ttq-theme').value = settings.theme;
        card.querySelector('.ttq-opacity').value = settings.opacity;
        card.querySelector('.ttq-width').value = settings.panelWidth;
        const updateRanges = () => {
            card.querySelector('.ttq-opacity-value').textContent = card.querySelector('.ttq-opacity').value;
            card.querySelector('.ttq-width-value').textContent = card.querySelector('.ttq-width').value;
        };
        card.querySelector('.ttq-opacity').addEventListener('input', updateRanges);
        card.querySelector('.ttq-width').addEventListener('input', updateRanges); updateRanges();
        card.querySelector('.ttq-cancel').addEventListener('click', () => wrap.remove());
        card.querySelector('.ttq-save').addEventListener('click', () => {
            const mode = card.querySelector('.ttq-refresh-mode').value;
            const fixed = Number(card.querySelector('.ttq-fixed').value);
            const min = Number(card.querySelector('.ttq-minsec').value);
            const max = Number(card.querySelector('.ttq-maxsec').value);
            if (![fixed,min,max].every(Number.isInteger) || fixed < 10 || fixed > 86400 || min < 10 || max < min || max > 86400) {
                alert('Intervals must be whole seconds: at least 10, maximum 86400, and random maximum must be >= minimum.'); return;
            }
            saveSettings({ refreshMode: mode, taskOrderMode: card.querySelector('.ttq-order-mode').value, fixedReloadSeconds: fixed, minReloadSeconds: min, maxReloadSeconds: max,
                theme: card.querySelector('.ttq-theme').value, opacity: Number(card.querySelector('.ttq-opacity').value), panelWidth: Number(card.querySelector('.ttq-width').value) });
            applyPanelAppearance(); wrap.remove();
        });
    }

    function applyPanelAppearance() {
        if (!panel) return;
        const themes = {
            travian: { bg:'#f7f1e4', fg:'#29231b', head:'#60482d', line:'#d5c6ad', status:'#eee3cf' },
            dark: { bg:'#25282d', fg:'#eeeeee', head:'#11151a', line:'#454b54', status:'#343a42' },
            light: { bg:'#ffffff', fg:'#222222', head:'#e7e7e7', line:'#dddddd', status:'#f1f1f1' },
            forest: { bg:'#e8f0e5', fg:'#203326', head:'#31583b', line:'#b7cbb7', status:'#d7e6d4' }
        };
        const t = themes[settings.theme] || themes.travian;
        panel.style.setProperty('--ttq-bg', t.bg); panel.style.setProperty('--ttq-fg', t.fg);
        panel.style.setProperty('--ttq-head', t.head); panel.style.setProperty('--ttq-line', t.line);
        panel.style.setProperty('--ttq-status', t.status);
        panel.style.setProperty('--ttq-opacity', String(Math.max(60,Math.min(100,Number(settings.opacity)||96))/100));
        panel.style.width = Math.max(260,Math.min(520,Number(settings.panelWidth)||310)) + 'px';
        if (settings.panelX !== null && settings.panelX !== undefined && Number.isFinite(Number(settings.panelX)) && Number.isFinite(Number(settings.panelY))) {
            panel.style.left = settings.panelX + 'px'; panel.style.top = settings.panelY + 'px'; panel.style.right = 'auto';
        }
    }

    function makePanelDraggable() {
        const handle = panel.querySelector('.ttq-head');
        let drag = null;
        handle.style.cursor = 'move';
        handle.addEventListener('pointerdown', e => {
            if (e.target.closest('button')) return;
            const r = panel.getBoundingClientRect();
            drag = { x:e.clientX, y:e.clientY, left:r.left, top:r.top };
            handle.setPointerCapture(e.pointerId); e.preventDefault();
        });
        handle.addEventListener('pointermove', e => {
            if (!drag) return;
            const left = Math.max(0, Math.min(innerWidth-panel.offsetWidth, drag.left+e.clientX-drag.x));
            const top = Math.max(0, Math.min(innerHeight-36, drag.top+e.clientY-drag.y));
            panel.style.left=left+'px'; panel.style.top=top+'px'; panel.style.right='auto';
        });
        const stop = () => {
            if (!drag) return; drag=null;
            const r=panel.getBoundingClientRect();
            settings.panelX=Math.round(r.left); settings.panelY=Math.round(r.top); storageSet(SETTINGS_KEY, settings);
        };
        handle.addEventListener('pointerup', stop); handle.addEventListener('pointercancel', stop);
    }

    function getPlayerId() {
        const html = document.documentElement.innerHTML;
        const patterns = [
            /heroV2\/head\/[^"'<>]*?\.(\d+)\.\d+\.png/i,
            /"playerId"\s*:\s*(\d+)/,
            /playerId\s*[:=]\s*["']?(\d+)/i
        ];
        for (const re of patterns) {
            const m = html.match(re);
            if (m) return String(m[1]);
        }
        const img = Array.from(document.images).map(x => x.src).find(x => /heroV2\/head\//i.test(x));
        if (img) {
            const m = img.match(/\.([0-9]+)\.\d+\.png(?:\?|$)/);
            if (m) return m[1];
        }
        return 'unknown';
    }

    const PLAYER_ID = getPlayerId();
    const ACCOUNT_PREFIX = PREFIX + PLAYER_ID + '_';
    const ACCOUNT_TASKS_KEY = ACCOUNT_PREFIX + 'TASKS';
    const ACCOUNT_LOCK_KEY = ACCOUNT_PREFIX + 'EXEC_LOCK';
    const NAV_LOCK_KEY = ACCOUNT_PREFIX + 'NAV_LOCK';

    function getTasks() {
        const value = storageGet(ACCOUNT_TASKS_KEY, []);
        if (!Array.isArray(value)) return [];
        // Migrate the old date-only queue into a persistent row order without
        // changing the original start times or task contents.
        const tasks = [...value];
        let next = tasks.reduce((m, t) => Math.max(m, Number(t.priority) || 0), 0) + 1;
        const legacy = tasks.filter(t => !Number.isFinite(Number(t.priority)))
            .sort((a, b) => Number(a.when || 0) - Number(b.when || 0));
        legacy.forEach(task => { task.priority = next++; });
        if (legacy.length) storageSet(ACCOUNT_TASKS_KEY, tasks);
        return tasks;
    }

    function orderedTasks(tasks) {
        return [...tasks].sort((a, b) => {
            const ap = Number.isFinite(Number(a.priority)) ? Number(a.priority) : Number.MAX_SAFE_INTEGER;
            const bp = Number.isFinite(Number(b.priority)) ? Number(b.priority) : Number.MAX_SAFE_INTEGER;
            return ap - bp || Number(a.when || 0) - Number(b.when || 0);
        });
    }

    function nextTaskPriority(tasks) {
        return tasks.reduce((m, t) => Math.max(m, Number(t.priority) || 0), 0) + 1;
    }

    function moveTask(taskId, direction) {
        if (settings.taskOrderMode === 'resources') return;
        const tasks = orderedTasks(getTasks());
        const index = tasks.findIndex(t => t.id === taskId);
        const target = index + direction;
        if (index < 0 || target < 0 || target >= tasks.length) return;
        [tasks[index], tasks[target]] = [tasks[target], tasks[index]];
        tasks.forEach((task, i) => { task.priority = i + 1; });
        saveTasks(tasks);
    }

    function saveTasks(tasks) {
        // Give legacy tasks a stable row priority the first time they are saved.
        const ordered = orderedTasks(tasks);
        ordered.forEach((task, i) => { if (!Number.isFinite(Number(task.priority))) task.priority = i + 1; });
        storageSet(ACCOUNT_TASKS_KEY, ordered);
        renderTasks();
    }

    function currentVillageId() {
        const selectors = [
            '.listEntry.village.active[data-did]',
            '#villageName input[data-did]',
            '[data-did].activeVillage'
        ];
        for (const selector of selectors) {
            const el = document.querySelector(selector);
            if (el && el.getAttribute('data-did')) return String(el.getAttribute('data-did'));
        }
        const activeLink = document.querySelector('.listEntry.village.active a[href*="newdid="]');
        if (activeLink) {
            const m = activeLink.href.match(/[?&]newdid=(\d+)/);
            if (m) return m[1];
        }
        const input = document.querySelector('#villageName input[name="villageName"]');
        if (input && input.getAttribute('data-did')) return input.getAttribute('data-did');
        const anyDid = document.documentElement.innerHTML.match(/villageId\s*:\s*(\d+)/);
        return anyDid ? anyDid[1] : '';
    }

    function currentSlotId() {
        const n = new URL(location.href).searchParams.get('id');
        return n && /^\d+$/.test(n) ? n : '';
    }

    function getBuildingLevel() {
        // Prefer explicit level elements on the building page; avoid guessing from unrelated page text.
        const selectors = [
            '.level', '.buildingLevel', '.buildingLevelValue', '.levelTag',
            '#build .level', '.buildingTitle .level', '.titleInHeader .level',
            '.building .level'
        ];
        for (const selector of selectors) {
            for (const node of document.querySelectorAll(selector)) {
                const text = (node.getAttribute('title') || node.getAttribute('aria-label') || node.textContent || '').trim();
                const match = text.match(/(?:level|lvl|stufe|niveau|уровень)\s*[:#-]?\s*(\d+)/i) || text.match(/^\s*(\d+)\s*$/);
                if (match) {
                    const value = Number(match[1]);
                    if (Number.isInteger(value) && value >= 0 && value <= 100) return value;
                }
            }
        }
        // Travian language variants usually expose the level in the building heading.
        const headings = Array.from(document.querySelectorAll('h1, h2, .buildingTitle, .titleInHeader'));
        for (const node of headings) {
            const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
            const match = text.match(/(?:level|lvl|stufe|niveau|уровень)\s*[:#-]?\s*(\d+)/i);
            if (match) return Number(match[1]);
        }
        return null;
    }

    function getBuildData() {
        if (!/\/slot(?:\/|$)/i.test(location.pathname) && !/\/building(?:\/|$)/i.test(location.pathname)) {
            return null;
        }
        const slotId = currentSlotId();
        if (!slotId) return null;

        for (const sc of Array.from(document.scripts)) {
            const code = sc.textContent || '';
            if (!code.includes('building/build/')) continue;
            const endpoint = code.match(/Travian\.Promises\.post\(\s*['"]building\/build\/(\d+)['"]/);
            const building = code.match(/buildingId\s*:\s*(\d+)/);
            if (endpoint && building) {
                return {
                    slotId: endpoint[1],
                    buildingId: building[1],
                    villageId: currentVillageId(),
                    level: getBuildingLevel()
                };
            }
        }
        return null;
    }

    function getTrainingData() {
        const onBuildingPage = /\/building(?:\/|$)/i.test(location.pathname);
        const onSlotPage = /\/slot(?:\/|$)/i.test(location.pathname);
        if (!onBuildingPage && !onSlotPage) return null;

        const form = document.querySelector('form[name="snd"]');
        if (!form) return null;

        // /building?id=... uses the building ID, while /slot?id=... uses
        // the village slot ID. On a slot page, read the actual building ID
        // from the same page metadata used by the building-upgrade handler.
        let buildingId = '';
        if (onBuildingPage) {
            buildingId = new URL(location.href).searchParams.get('id') || '';
        } else {
            const buildData = getBuildData();
            buildingId = buildData?.buildingId || '';
        }
        if (!/^\d+$/.test(String(buildingId))) return null;

        const unitInputs = Array.from(form.querySelectorAll('input[name^="t"]'))
            .filter(input => /^t\d+$/.test(input.name));
        if (!unitInputs.length) return null;
        return {
            buildingId: String(buildingId),
            villageId: currentVillageId(),
            form,
            unitInputs
        };
    }

    function parseGameNumber(value) {
        const digits = String(value || '').replace(/[^0-9]/g, '');
        return digits ? parseInt(digits, 10) : 0;
    }

    function taskTime(value) {
        const d = new Date(value);
        return Number.isNaN(d.getTime()) ? 0 : d.getTime();
    }

    function formatDate(ts) {
        return new Date(ts).toLocaleString();
    }

    function setStatus(message) {
        if (statusNode) statusNode.textContent = message;
        console.info('[TTQ Sinix ' + VERSION + ']', message);
    }

    function ensurePanel() {
        if (panel) return;
        panel = document.createElement('section');
        panel.id = 'ttq-sina-panel';
        panel.innerHTML = `
            <div class="ttq-head">
                <span>Travian Task Queue <small>Sinix Edition</small></span>
                <span><button type="button" class="ttq-manager" title="Task Manager">☷</button> <button type="button" class="ttq-settings" title="Settings">⚙</button> <button type="button" class="ttq-min" title="Collapse">−</button></span>
            </div>
            <div class="ttq-body">
                <div class="ttq-meta"></div>
                <div class="ttq-status" role="status">Starting…</div>
                <div class="ttq-queue-hint">Task list is available in Task Manager.</div>
                <div class="ttq-foot">Build + troop scheduler · no Gold actions</div>
            </div>`;
        document.body.appendChild(panel);
        statusNode = panel.querySelector('.ttq-status');

        panel.querySelector('.ttq-settings').addEventListener('click', openSettingsDialog);
        panel.querySelector('.ttq-manager').addEventListener('click', openTaskManagerDialog);
        panel.querySelector('.ttq-min').addEventListener('click', () => {
            panel.classList.toggle('ttq-collapsed');
            panel.querySelector('.ttq-min').textContent =
                panel.classList.contains('ttq-collapsed') ? '+' : '−';
        });

        const css = document.createElement('style');
        css.textContent = `
#ttq-sina-panel{position:fixed;z-index:2147483000;top:90px;right:14px;width:310px;max-height:70vh;overflow:hidden;background:var(--ttq-bg,#f7f1e4);color:var(--ttq-fg,#29231b);opacity:var(--ttq-opacity,.96);border:2px solid #6f5637;border-radius:8px;box-shadow:0 4px 18px #0007;font:13px/1.4 Arial,sans-serif}
#ttq-sina-panel .ttq-head{display:flex;justify-content:space-between;align-items:center;padding:8px 10px;background:var(--ttq-head,#60482d);color:var(--ttq-fg,#fff);font-weight:bold}
#ttq-sina-panel .ttq-head small{font-weight:normal;opacity:.8;margin-left:5px}
#ttq-sina-panel button{cursor:pointer}
#ttq-sina-panel .ttq-settings,#ttq-sina-panel .ttq-manager{border:0;background:transparent;color:#fff;font-size:15px;padding:2px 5px}
#ttq-sina-panel .ttq-min{border:0;background:transparent;color:#fff;font-size:19px;line-height:18px}
#ttq-sina-panel .ttq-body{padding:9px;max-height:calc(70vh - 38px);overflow:auto}
#ttq-sina-panel .ttq-meta{font-size:11px;color:#625744;margin-bottom:6px;overflow-wrap:anywhere}
#ttq-sina-panel .ttq-status{padding:6px;background:var(--ttq-status,#eee3cf);border-radius:4px;margin-bottom:7px;min-height:18px}
#ttq-sina-panel .ttq-task{padding:7px 5px;border-top:1px solid var(--ttq-line,#d5c6ad)}
#ttq-sina-panel .ttq-task strong{display:block}
#ttq-sina-panel .ttq-task small{display:block;color:#6b6255}
#ttq-sina-panel .ttq-remove{border:1px solid #a88f70;background:#fff7e9;border-radius:4px;color:#5a2c20}
#ttq-sina-panel .ttq-task{display:grid;grid-template-columns:42px 1fr auto;gap:5px;align-items:center}
#ttq-sina-panel .ttq-task .ttq-task-actions{display:flex;gap:2px;align-items:center}
#ttq-sina-panel .ttq-task .ttq-move,#ttq-sina-panel .ttq-task .ttq-pause{padding:2px 5px;border:1px solid #a88f70;border-radius:3px;background:#fff7e9;color:#352713}
#ttq-sina-panel .ttq-task .ttq-task-info{min-width:0}
#ttq-sina-panel .ttq-task .ttq-task-info strong,#ttq-sina-panel .ttq-task .ttq-task-info small{overflow-wrap:anywhere}
#ttq-sina-panel .ttq-order-label{font-size:10px;margin:0 0 5px;color:var(--ttq-fg)}
#ttq-sina-panel .ttq-foot{font-size:10px;color:#776b5a;margin-top:8px}
#ttq-sina-panel.ttq-collapsed .ttq-body{display:none}
.ttq-sina-schedule{display:inline-block;margin:7px 6px 7px 0;padding:7px 12px;border:1px solid #6d512e;border-radius:4px;background:#f2dfb6;color:#352713;font-weight:bold;cursor:pointer}
#ttq-sina-dialog{position:fixed;z-index:2147483001;inset:0;background:#0008;display:flex;align-items:center;justify-content:center}
#ttq-sina-dialog .ttq-card{background:#f7f1e4;color:#29231b;padding:18px;border:2px solid #6f5637;border-radius:8px;min-width:280px;max-width:min(760px,92vw);max-height:84vh;overflow:auto;font:14px Arial}
#ttq-sina-dialog .ttq-manager-list{margin-top:10px;max-height:60vh;overflow:auto}
#ttq-sina-dialog .ttq-manager-row{display:grid;grid-template-columns:34px minmax(180px,1fr) auto;gap:8px;align-items:center;padding:9px 4px;border-top:1px solid #d5c6ad}
#ttq-sina-dialog .ttq-manager-row small{display:block;color:#665b4d;margin-top:3px}
#ttq-sina-dialog .ttq-manager-actions{display:flex;gap:4px;flex-wrap:wrap}
#ttq-sina-dialog .ttq-manager-actions button{margin:0;padding:5px 7px}
#ttq-sina-dialog input:not([type=checkbox]){display:block;width:100%;box-sizing:border-box;margin:10px 0;padding:7px}
/* Travian's global select rules can compress the control and clip its text.
   Give dialog selects an explicit, stable control height and vertical alignment. */
#ttq-sina-dialog select{display:block!important;width:100%!important;box-sizing:border-box!important;height:38px!important;min-height:38px!important;line-height:normal!important;font:14px Arial,sans-serif!important;padding:6px 30px 6px 9px!important;margin:10px 0!important;vertical-align:middle!important;}
#ttq-sina-dialog select option{font:14px Arial,sans-serif!important;line-height:normal!important;padding:4px!important;}
#ttq-sina-dialog input[type=checkbox]{display:inline-block;width:auto;margin:4px 6px 4px 0}
#ttq-sina-dialog button{margin:4px;padding:7px 12px}
`;
        document.head.appendChild(css);
        renderTasks();
        applyPanelAppearance();
        makePanelDraggable();
    }

    function renderTasks() {
        if (!panel) return;
        const meta = panel.querySelector('.ttq-meta');
        meta.textContent = 'Player ID: ' + PLAYER_ID + ' · Village: ' + (currentVillageId() || 'not detected');
        if (taskManagerWrap) renderTaskManagerDialog();
    }

    function openTaskManagerDialog() {
        if (taskManagerWrap) return;
        taskManagerWrap = document.createElement('div');
        taskManagerWrap.id = 'ttq-sina-dialog';
        const card = document.createElement('div'); card.className = 'ttq-card';
        card.innerHTML = '<strong>Travian Task Queue <small>Sinix Edition</small></strong><p>Task Manager · reorder, pause, resume or remove tasks.</p><p class="ttq-mode-note"></p><div class="ttq-manager-list"></div><div><button type="button" class="ttq-manager-close">Close</button></div>';
        taskManagerWrap.appendChild(card); document.body.appendChild(taskManagerWrap);
        taskManagerWrap.querySelector('.ttq-manager-close').addEventListener('click', () => { taskManagerWrap.remove(); taskManagerWrap = null; });
        renderTaskManagerDialog();
    }

    function renderTaskManagerDialog() {
        if (!taskManagerWrap) return;
        const list = taskManagerWrap.querySelector('.ttq-manager-list');
        if (!list) return;
        const note = taskManagerWrap.querySelector('.ttq-mode-note');
        if (note) note.textContent = settings.taskOrderMode === 'resources' ? 'Resource Priority is active: manual move controls are disabled. Saved manual order is preserved.' : 'Manual Priority is active: task order controls are enabled.';
        list.innerHTML = '';
        const tasks = orderedTasks(getTasks());
        if (!tasks.length) { list.textContent = 'No scheduled tasks.'; return; }
        tasks.forEach((task, index) => {
            const row = document.createElement('div'); row.className = 'ttq-manager-row';
            const rank = document.createElement('strong'); rank.textContent = '#' + (index + 1);
            const info = document.createElement('div');
            const title = document.createElement('strong');
            title.textContent = task.type === 'troop-training' ? 'Train ' + task.amount + ' × ' + task.unitName : 'Upgrade slot ' + task.slotId + ' · building ' + task.buildingId + (Number.isInteger(task.levelFrom) && Number.isInteger(task.levelTo) ? ' · Lv. ' + task.levelFrom + ' → ' + task.levelTo : ' · level target not set');
            const detail = document.createElement('small');
            detail.textContent = 'Village ' + task.villageId + ' · ' + (task.when <= Date.now() ? 'As soon as possible' : formatDate(task.when)) + ' · ' + (task.paused ? 'PAUSED' : (task.state || 'scheduled'));
            info.append(title, detail);
            const actions = document.createElement('div'); actions.className = 'ttq-manager-actions';
            const makeButton = (label, titleText, fn, disabled=false) => { const b=document.createElement('button'); b.type='button'; b.textContent=label; b.title=titleText; b.disabled=disabled; b.addEventListener('click',fn); return b; };
            actions.append(
                makeButton('↑','Manual ordering is disabled in Resource Priority',()=>moveTask(task.id,-1),index===0 || settings.taskOrderMode === 'resources'),
                makeButton('↓','Manual ordering is disabled in Resource Priority',()=>moveTask(task.id,1),index===tasks.length-1 || settings.taskOrderMode === 'resources'),
                makeButton(task.paused?'▶':'Ⅱ',task.paused?'Resume':'Pause',()=>updateTask(task.id,{paused:!task.paused})),
                ...(task.state === 'confirmation required' ? [makeButton('↻','Retry only after checking that the upgrade did not happen',()=>{ if(confirm('Check the building first. Retry this upgrade only if the level did not increase. Continue?')) updateTask(task.id,{state:'scheduled',confirmationRequiredAt:0,paused:false}); })] : []),
                makeButton('×','Remove task',()=>removeTask(task.id))
            );
            row.append(rank,info,actions); list.appendChild(row);
        });
    }

    function openScheduleDialog(data) {
        if (document.getElementById('ttq-sina-dialog')) return;
        const wrap = document.createElement('div');
        wrap.id = 'ttq-sina-dialog';
        const card = document.createElement('div');
        card.className = 'ttq-card';
        const defaultDate = new Date(Date.now());
        defaultDate.setSeconds(0, 0);
        const localValue = new Date(defaultDate.getTime() - defaultDate.getTimezoneOffset() * 60000)
            .toISOString().slice(0, 16);
        card.innerHTML = `
            <strong>Schedule building upgrade</strong>
            <div>Slot ${data.slotId} · Building ${data.buildingId} · Village ${data.villageId || '?'}</div>
            <div>Target: Level ${Number.isInteger(data.level) ? data.level + ' → ' + (data.level + 1) : 'cannot be detected'}</div>
            <label><input class="ttq-now" type="checkbox" checked> Start as soon as possible (wait for resources and prerequisites)</label>
            <label>Or start checking from this local time</label>
            <input class="ttq-when" type="datetime-local" value="${localValue}">
            <div>
                <button type="button" class="ttq-add">Add task</button>
                <button type="button" class="ttq-cancel">Cancel</button>
            </div>
            <small>Only the normal free upgrade button is used. Gold/master-builder buttons are never clicked.</small>`;
        wrap.appendChild(card);
        document.body.appendChild(wrap);
        const nowBox = card.querySelector('.ttq-now');
        const whenInput = card.querySelector('.ttq-when');
        nowBox.addEventListener('change', () => { whenInput.disabled = nowBox.checked; });
        whenInput.disabled = true;
        card.querySelector('.ttq-cancel').addEventListener('click', () => wrap.remove());
        card.querySelector('.ttq-add').addEventListener('click', () => {
            const when = nowBox.checked ? Date.now() : taskTime(whenInput.value);
            if (!when || when < Date.now() - 5000) {
                alert('Choose a valid start time.');
                return;
            }
            if (!data.villageId) {
                alert('Could not identify the active village on this page.');
                return;
            }
            if (!Number.isInteger(data.level)) {
                alert('Could not read this building level. No task was added, because the target level must be known.');
                return;
            }
            const tasks = getTasks();
            tasks.push({
                id: 'ttq-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
                priority: nextTaskPriority(tasks),
                type: 'building-upgrade',
                resourceCost: getVisibleBuildingCost(),
                slotId: String(data.slotId),
                buildingId: String(data.buildingId),
                villageId: String(data.villageId),
                levelFrom: data.level,
                levelTo: data.level + 1,
                when,
                state: 'scheduled',
                attempts: 0
            });
            storageSet(ACCOUNT_TASKS_KEY, tasks);
            wrap.remove();
            renderTasks();
            setStatus('Task added for ' + formatDate(when));
        });
    }

    function addScheduleButton() {
        const data = getBuildData();
        if (!data || document.getElementById('ttq-sina-schedule')) return;
        const button = document.createElement('button');
        button.type = 'button';
        button.id = 'ttq-sina-schedule';
        button.className = 'ttq-sina-schedule';
        button.textContent = '＋ Schedule upgrade';
        button.addEventListener('click', () => openScheduleDialog(data));
        const container = document.querySelector('.upgradeButtonsContainer') ||
            document.querySelector('.upgradeBlocked') ||
            document.querySelector('#content h1')?.parentElement;
        if (container) container.insertBefore(button, container.firstChild);
        else document.body.appendChild(button);
        setStatus('Building page detected: slot ' + data.slotId + ', building ' + data.buildingId);
    }

    function openTrainingDialog(data) {
        if (document.getElementById('ttq-sina-dialog')) return;
        const wrap = document.createElement('div');
        wrap.id = 'ttq-sina-dialog';
        const card = document.createElement('div');
        card.className = 'ttq-card';
        const options = data.unitInputs.map(input => {
            const details = input.closest('.details');
            const name = details?.querySelector('.tit a:not(:has(img))')?.textContent?.trim() ||
                details?.querySelector('.tit img')?.getAttribute('title') || input.name;
            return `<option value="${input.name}">${name.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}</option>`;
        }).join('');
        const defaultDate = new Date();
        const localValue = new Date(defaultDate.getTime() - defaultDate.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
        card.innerHTML = `
            <strong>Schedule troop training</strong>
            <div>Building ${data.buildingId} · Village ${data.villageId || '?'}</div>
            <label>Troop type</label><select class="ttq-unit">${options}</select>
            <label>Amount</label><input class="ttq-amount" type="number" min="1" max="9999" step="1" value="1">
            <label><input class="ttq-now" type="checkbox" checked> Start as soon as possible (wait for resources)</label>
            <label>Or start checking from this local time</label><input class="ttq-when" type="datetime-local" value="${localValue}" disabled>
            <div><button type="button" class="ttq-add">Add task</button><button type="button" class="ttq-cancel">Cancel</button></div>
            <small>The script uses the game's current training form and checksum. It will not spend Gold.</small>`;
        wrap.appendChild(card);
        document.body.appendChild(wrap);
        const nowBox = card.querySelector('.ttq-now');
        const whenInput = card.querySelector('.ttq-when');
        nowBox.addEventListener('change', () => { whenInput.disabled = nowBox.checked; });
        card.querySelector('.ttq-cancel').addEventListener('click', () => wrap.remove());
        card.querySelector('.ttq-add').addEventListener('click', () => {
            const unitInputName = card.querySelector('.ttq-unit').value;
            const amount = parseInt(card.querySelector('.ttq-amount').value, 10);
            const when = nowBox.checked ? Date.now() : taskTime(whenInput.value);
            const input = data.unitInputs.find(x => x.name === unitInputName);
            const details = input?.closest('.details');
            const unitName = details?.querySelector('.tit a:not(:has(img))')?.textContent?.trim() ||
                details?.querySelector('.tit img')?.getAttribute('title') || unitInputName;
            if (!input || !Number.isInteger(amount) || amount < 1 || amount > 9999 || !when || when < Date.now() - 5000) {
                alert('Check troop type, amount and start time.');
                return;
            }
            if (!data.villageId) { alert('Could not identify the active village.'); return; }
            const tasks = getTasks();
            const unitCost = getTroopCost(input);
            tasks.push({
                id: 'ttq-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
                priority: nextTaskPriority(tasks),
                resourceCost: unitCost ? unitCost.map(v => v * amount) : null,
                type: 'troop-training', buildingId: data.buildingId,
                unitInputName, unitName, amount, villageId: String(data.villageId), when,
                state: 'scheduled', attempts: 0
            });
            saveTasks(tasks);
            wrap.remove();
            setStatus('Troop task added. Waiting for its start time and resources.');
        });
    }

    function addTrainingScheduleButton() {
        const data = getTrainingData();
        if (!data || document.getElementById('ttq-sina-train-schedule')) return;
        const button = document.createElement('button');
        button.type = 'button';
        button.id = 'ttq-sina-train-schedule';
        button.className = 'ttq-sina-schedule';
        button.textContent = '＋ Schedule training';
        button.addEventListener('click', () => openTrainingDialog(data));
        const form = data.form;
        const submit = form.querySelector('#s1,button[name="s1"]');
        if (submit?.parentElement) submit.parentElement.insertBefore(button, submit);
        else form.appendChild(button);
        setStatus('Training page detected: building ' + data.buildingId);
    }

    function acquireLock() {
        const now = Date.now();
        const lock = storageGet(ACCOUNT_LOCK_KEY, null);
        if (lock && lock.until > now && lock.tabId !== tabId) return false;
        storageSet(ACCOUNT_LOCK_KEY, { tabId, until: now + 30000 });
        return true;
    }

    function releaseLock() {
        const lock = storageGet(ACCOUNT_LOCK_KEY, null);
        if (lock && lock.tabId === tabId) storageSet(ACCOUNT_LOCK_KEY, null);
    }

    function removeTask(taskId) {
        saveTasks(getTasks().filter(t => t.id !== taskId));
        releaseLock();
    }

    function updateTask(taskId, patch) {
        const tasks = getTasks();
        const task = tasks.find(t => t.id === taskId);
        if (task) Object.assign(task, patch);
        saveTasks(tasks);
    }

    function installApiMonitor() {
        const api = window.Travian && window.Travian.Promises;
        if (!api || typeof api.post !== 'function' || api.post.__ttqSinaWrapped) return;
        const original = api.post;
        function wrappedPost(endpoint, ...args) {
            const active = window.__TTQ_SINA_ACTIVE_TASK;
            const isTarget = active && String(endpoint) === 'building/build/' + active.slotId;
            let result;
            try {
                result = original.call(this, endpoint, ...args);
            } catch (error) {
                if (isTarget) failActiveTask(active, error);
                throw error;
            }
            if (isTarget && result && typeof result.then === 'function') {
                Promise.resolve(result).then(
                    () => finishActiveTask(active),
                    error => failActiveTask(active, error)
                );
            }
            return result;
        }
        wrappedPost.__ttqSinaWrapped = true;
        api.post = wrappedPost;
        apiHookInstalled = true;
    }

    function finishActiveTask(task) {
        if (!task || !window.__TTQ_SINA_ACTIVE_TASK) return;
        window.__TTQ_SINA_ACTIVE_TASK = null;
        if (pendingApiTimer) clearTimeout(pendingApiTimer);
        updateTask(task.id, { state: 'verifying-upgrade', apiAcceptedAt: Date.now() });
        releaseLock();
        setStatus('Upgrade request accepted. Verifying the building level before removing the task.');
    }

    function failActiveTask(task, error) {
        if (!task) return;
        window.__TTQ_SINA_ACTIVE_TASK = null;
        if (pendingApiTimer) clearTimeout(pendingApiTimer);
        updateTask(task.id, {
            state: 'confirmation required',
            confirmationRequiredAt: Date.now(),
            attempts: (task.attempts || 0) + 1,
            lastError: String(error && (error.message || error) || 'request rejected')
        });
        releaseLock();
        setStatus('The game rejected or failed to confirm the request. Automatic retry is paused; check the level and requirements before retrying.');
    }

    function activeVillageMatches(task) {
        const active = currentVillageId();
        return active && String(active) === String(task.villageId);
    }

    function findNormalBuildButton() {
        const buttons = Array.from(document.querySelectorAll('button[onclick], button'));
        return buttons.find(button => {
            const code = (button.getAttribute('onclick') || '') + ' ' +
                (button.textContent || '') + ' ' + (button.className || '');
            const hasBuildFunction = /build_[A-Za-z0-9_$]+\s*\(/.test(code);
            const forbidden = button.disabled ||
                button.classList.contains('disabled') ||
                /\bgold\b|\bbuilder\b|master builder|coins=/i.test(code) ||
                button.hasAttribute('coins');
            return hasBuildFunction && !forbidden;
        }) || null;
    }

    function executeTaskOnCurrentPage(task) {
        if (!acquireLock()) return;
        const data = getBuildData();
        if (!data || String(data.slotId) !== String(task.slotId) ||
            String(data.buildingId) !== String(task.buildingId) ||
            !activeVillageMatches(task)) {
            releaseLock();
            setStatus('Waiting for the correct building page…');
            return;
        }

        if (!Number.isInteger(task.levelFrom) || !Number.isInteger(task.levelTo)) {
            updateTask(task.id, { state: 'level target required', paused: true });
            releaseLock();
            setStatus('This older task has no saved target level. Remove it and create it again so the queue knows the exact level to reach.');
            return;
        }
        const liveLevel = getBuildingLevel();
        if (!Number.isInteger(liveLevel)) {
            updateTask(task.id, { state: 'waiting for readable building level', resourceBlockedUntil: Date.now() + 60000 });
            releaseLock();
            setStatus('Cannot read the current building level. The upgrade was not sent.');
            return;
        }
        if (liveLevel >= task.levelTo) {
            removeTask(task.id);
            setStatus('Target level already reached. Task removed.');
            return;
        }
        if (liveLevel !== task.levelFrom) {
            updateTask(task.id, { state: 'level target required', paused: true, observedLevel: liveLevel });
            releaseLock();
            setStatus('Building level changed since this task was created. Task paused to prevent an unintended upgrade.');
            return;
        }

        const button = findNormalBuildButton();
        if (!button) {
            updateTask(task.id, { state: 'waiting for upgrade requirements', resourceBlockedUntil: Date.now() + 30000 });
            releaseLock();
            setStatus('The requirements for this upgrade are not available yet. The task remains queued and will be checked again.');
            maybeWaitReload(1200);
            return;
        }

        window.__TTQ_SINA_ACTIVE_TASK = task;
        updateTask(task.id, { state: 'sending', attempts: task.attempts || 0, lastSubmitAt: Date.now(), levelBefore: liveLevel, targetLevel: task.levelTo });
        setStatus('Sending upgrade request…');
        button.click();

        pendingApiTimer = setTimeout(() => {
            if (window.__TTQ_SINA_ACTIVE_TASK && window.__TTQ_SINA_ACTIVE_TASK.id === task.id) {
                window.__TTQ_SINA_ACTIVE_TASK = null;
                updateTask(task.id, {
                    state: 'verifying-upgrade',
                    verificationStartedAt: Date.now(),
                    attempts: (task.attempts || 0) + 1
                });
                releaseLock();
                setStatus('Checking the saved target level. The task will not be sent again while its result is uncertain.');
            }
        }, 12000);
    }

    function getResourceAmounts() {
        const ids = ['l1', 'l2', 'l3', 'l4'];
        const values = ids.map(id => {
            const node = document.getElementById(id);
            return node ? parseGameNumber(node.textContent) : null;
        });
        return values.every(v => v !== null) ? values : null;
    }

    function getTroopCost(input) {
        const details = input?.closest('.details');
        const charges = details?.querySelector('.charges');
        if (!charges) return null;
        const values = Array.from(charges.querySelectorAll('.inlineIcon.resource'))
            .filter(el => !/free crop/i.test(el.getAttribute('title') || ''))
            .slice(0, 4)
            .map(el => parseGameNumber(el.textContent));
        return values.length === 4 ? values : null;
    }

    function getMaxTrainable(input) {
        const details = input?.closest('.details');
        const link = details?.querySelector('.cta a');
        return link ? parseGameNumber(link.textContent) : null;
    }

    function getTrainingQueueCount(unitClass) {
        let total = 0;
        for (const row of document.querySelectorAll('.under_progress td.desc')) {
            const img = row.querySelector('img.unit');
            if (!img || !Array.from(img.classList).includes(unitClass)) continue;
            const match = row.textContent.match(/[\d,\u202f\u202d]+/);
            if (match) total += parseGameNumber(match[0]);
        }
        return total;
    }

    function removeCompletedTask(task) {
        saveTasks(getTasks().filter(t => t.id !== task.id));
        releaseLock();
        setStatus('Game accepted the task: ' + (task.type === 'troop-training' ? 'training ' + task.unitName : 'building upgrade') + '.');
    }

    function executeTrainingTask(task) {
        if (!acquireLock()) return;
        const data = getTrainingData();
        if (!data || String(data.buildingId) !== String(task.buildingId) || !activeVillageMatches(task)) {
            releaseLock();
            setStatus('Waiting for the correct village training page…');
            return;
        }
        const input = data.unitInputs.find(x => x.name === task.unitInputName);
        if (!input) {
            updateTask(task.id, { state: 'waiting for unit prerequisite' });
            releaseLock();
            maybeWaitReload(1200);
            return;
        }
        const details = input.closest('.details');
        const unitImage = details?.querySelector('.tit img.unit');
        const unitTitle = unitImage?.getAttribute('title') || unitImage?.getAttribute('alt') || task.unitName;
        const unitClass = unitImage ? Array.from(unitImage.classList).find(c => /^u\d+$/.test(c)) : '';
        if (!unitClass) { releaseLock(); setStatus('Could not identify the troop type in the live form.'); return; }

        if (task.state === 'submitted') {
            const currentCount = getTrainingQueueCount(task.unitClassForQueue || unitClass);
            const increase = currentCount - Number(task.queueBefore || 0);
            if (increase >= Number(task.amount)) {
                removeCompletedTask(task);
                return;
            }
            if (Date.now() - Number(task.lastSubmitAt || 0) < 20000) {
                releaseLock();
                setStatus('Checking whether the training request was accepted…');
                return;
            }
            updateTask(task.id, { state: 'waiting for resources / retry', attempts: (task.attempts || 0) + 1 });
        }

        const resources = getResourceAmounts();
        const cost = getTroopCost(input);
        if (!resources || !cost) {
            releaseLock();
            setStatus('Cannot read live resources or troop costs on this page. Task remains queued.');
            return;
        }
        // Cache the live total cost so Resource Priority can skip this task on
        // later scheduler passes when this village cannot yet afford it.
        updateTask(task.id, { resourceCost: cost.map(v => v * Number(task.amount)) });
        const maxTrainable = getMaxTrainable(input);
        if (maxTrainable !== null && maxTrainable < Number(task.amount)) {
            updateTask(task.id, { state: 'waiting for resources / training capacity' });
            releaseLock();
            setStatus('The game currently allows only ' + maxTrainable + ' of ' + task.unitName + '. Waiting for enough capacity/resources.');
            maybeWaitReload(1200);
            return;
        }
        const required = cost.map(v => v * Number(task.amount));
        if (required.some((v, i) => resources[i] < v)) {
            updateTask(task.id, { state: 'waiting for resources' });
            releaseLock();
            setStatus('Waiting for enough resources to train ' + task.amount + ' × ' + task.unitName + '.');
            maybeWaitReload(1200);
            return;
        }

        const form = data.form;
        const submit = form.querySelector('#s1,button[name="s1"]');
        if (!submit || submit.disabled || submit.classList.contains('disabled')) {
            updateTask(task.id, { state: 'waiting for training form / prerequisite' });
            releaseLock();
            maybeWaitReload(1200);
            return;
        }
        const queueBefore = getTrainingQueueCount(unitTitle);
        input.value = String(task.amount);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        updateTask(task.id, {
            state: 'submitted', queueBefore,
            unitTitleForQueue: unitTitle,
            unitClassForQueue: unitClass,
            lastSubmitAt: Date.now(),
            attempts: task.attempts || 0
        });
        setStatus('Submitting the normal training form…');
        submit.click();
        setTimeout(() => releaseLock(), 8000);
    }

    function getResourceProduction() {
        // Travian exposes the active village production in its page bootstrap object.
        const production = window.resources && window.resources.production;
        if (!production) return null;
        const values = ['l1','l2','l3','l4'].map(k => Number(production[k]));
        return values.every(v => Number.isFinite(v) && v >= 0) ? values : null;
    }

    function getVisibleBuildingCost() {
        const root = document.querySelector('.upgradeBuilding #contract, .upgradeBuilding');
        if (!root) return null;
        const nodes = Array.from(root.querySelectorAll('.charges .inlineIcon.resource'))
            .filter(el => !/free crop/i.test(el.getAttribute('title') || ''));
        const vals = nodes.slice(0,4).map(el => parseGameNumber(el.querySelector('.value')?.textContent || el.textContent));
        return vals.length === 4 && vals.every(v => v !== null) ? vals : null;
    }

    function taskCost(task) {
        if (Array.isArray(task.resourceCost) && task.resourceCost.length === 4) return task.resourceCost.map(Number);
        if (task.type !== 'troop-training' && String(task.villageId) === String(currentVillageId())) {
            const data = getBuildData();
            if (data && String(data.buildingId) === String(task.buildingId) && String(data.slotId) === String(task.slotId)) {
                return getVisibleBuildingCost();
            }
        }
        return null;
    }

    function estimateResourceWait(cost, stock, production) {
        if (!cost || !stock || !production) return null;
        let seconds = 0;
        for (let i=0;i<4;i++) {
            const missing = Number(cost[i] || 0) - Number(stock[i] || 0);
            if (missing <= 0) continue;
            if (!(production[i] > 0)) return Infinity;
            seconds = Math.max(seconds, missing / production[i] * 3600);
        }
        return seconds;
    }

    function currentTaskPageMatches(task) {
        if (!task) return false;
        if (task.type === 'troop-training') {
            const data = getTrainingData();
            return !!(data && String(data.buildingId) === String(task.buildingId) && activeVillageMatches(task));
        }
        return (/\/slot(?:\/|$)|\/building(?:\/|$)/i.test(location.pathname)) &&
            String(currentSlotId()) === String(task.slotId) && activeVillageMatches(task);
    }

    function clearNavigationLockIfArrived() {
        const lock = storageGet(NAV_LOCK_KEY, null);
        if (!lock) return false;
        const task = getTasks().find(t => t.id === lock.taskId);
        if (task && currentTaskPageMatches(task)) {
            storageSet(NAV_LOCK_KEY, null);
            updateTask(task.id, { state: 'scheduled', navAttemptAt: 0 });
            return true;
        }
        if (Date.now() >= Number(lock.until || 0)) {
            storageSet(NAV_LOCK_KEY, null);
            if (task) updateTask(task.id, { state: 'navigation timed out; waiting', navAttemptAt: Date.now() });
            return false;
        }
        return true;
    }

    function beginTaskNavigation(task, targetUrl, state) {
        const now = Date.now();
        const existing = storageGet(NAV_LOCK_KEY, null);
        if (existing && existing.until > now) return false;
        storageSet(NAV_LOCK_KEY, { taskId: task.id, villageId: String(task.villageId), until: now + 60000 });
        updateTask(task.id, { state, navAttemptAt: now });
        location.href = targetUrl;
        return true;
    }

    function navigateToTaskVillage(task) {
        if (!task || !task.villageId || String(task.villageId) === String(currentVillageId())) return false;
        const target = new URL(task.type === 'troop-training' ? '/building' : '/slot', location.origin);
        target.searchParams.set('id', task.type === 'troop-training' ? task.buildingId : task.slotId);
        target.searchParams.set('newdid', task.villageId);
        setStatus('Next resource check: opening village ' + task.villageId + ' for its queued task.');
        return beginTaskNavigation(task, target.pathname + target.search, 'opening target village/building');
    }

    function scheduleResourceRefresh(tasks) {
        if (settings.refreshMode === 'off') {
            if (window[VILLAGE_WAKE_TIMER_KEY]) clearTimeout(window[VILLAGE_WAKE_TIMER_KEY]);
            window[VILLAGE_WAKE_TIMER_KEY] = null;
            return;
        }
        if (settings.taskOrderMode !== 'resources') return;
        const now = Date.now();
        const village = String(currentVillageId() || '');
        const stock = getResourceAmounts();
        const production = getResourceProduction();
        let changed = false;

        // Update readiness only from the village currently displayed. Never mix
        // stocks or production from different villages.
        if (village && stock && production) {
            for (const task of tasks) {
                if (task.paused || Number(task.when) > now || String(task.villageId) !== village) continue;
                let cost = taskCost(task);
                if (cost && cost.length === 4) {
                    if (JSON.stringify(task.resourceCost || null) !== JSON.stringify(cost)) {
                        task.resourceCost = cost.map(Number);
                        changed = true;
                    }
                    const wait = estimateResourceWait(cost, stock, production);
                    const readyAt = Number.isFinite(wait) ? (wait <= 2 ? 0 : now + Math.ceil(wait * 1000) + 2500) : 0;
                    if (Number(task.resourceReadyAt || 0) !== readyAt) {
                        task.resourceReadyAt = readyAt;
                        changed = true;
                    }
                }
            }
        }
        if (changed) saveTasks(tasks);

        // One tab-wide wake timer covers every village. On expiry it navigates
        // directly to the village whose earliest queued task should be ready.
        const future = tasks
            .filter(t => !t.paused && Number(t.when) <= now && Number(t.resourceReadyAt) > now)
            .sort((a,b) => Number(a.resourceReadyAt) - Number(b.resourceReadyAt));
        if (!future.length) return;
        const next = future[0];
        const delay = Math.max(1000, Number(next.resourceReadyAt) - now + 500);
        if (window[VILLAGE_WAKE_TIMER_KEY]) clearTimeout(window[VILLAGE_WAKE_TIMER_KEY]);
        window[VILLAGE_WAKE_TIMER_KEY] = setTimeout(() => {
            window[VILLAGE_WAKE_TIMER_KEY] = null;
            const latest = getTasks().find(t => t.id === next.id && !t.paused);
            if (!latest) return;
            if (String(latest.villageId) !== String(currentVillageId())) {
                navigateToTaskVillage(latest);
            } else {
                // Re-read the live village page; no blind reload is used here.
                schedulerTick();
            }
        }, Math.min(delay, 2147483000));
        setStatus('Resource Priority: next village check in about ' + Math.ceil(delay/60000) + ' min.');
    }

    function taskAffordableInActiveVillage(task, resources) {
        if (!resources || !task.resourceCost || !Array.isArray(task.resourceCost) || task.resourceCost.length !== 4) return null;
        return task.resourceCost.every((cost, i) => resources[i] >= Number(cost || 0));
    }

    function taskResourcePressure(task, resources) {
        if (!Array.isArray(task.resourceCost) || !resources) return Number.POSITIVE_INFINITY;
        return task.resourceCost.reduce((score, cost, i) => {
            const stock = Number(resources[i] || 0);
            return score + (Number(cost || 0) / Math.max(stock, 1));
        }, 0);
    }

    function chooseDueTask(tasks) {
        const now = Date.now();
        const due = orderedTasks(tasks.filter(t =>
            !t.paused &&
            t.state !== 'confirmation required' &&
            !(Number(t.navAttemptAt) && now - Number(t.navAttemptAt) < 45000) &&
            Number(t.when) <= now &&
            (!Number(t.resourceReadyAt) || Number(t.resourceReadyAt) <= now)
        ));
        if (!due.length) return null;

        const activeVillage = String(currentVillageId() || '');
        const activeTasks = due.filter(t => String(t.villageId) === activeVillage);
        const resources = getResourceAmounts();
        const onBuildingPage = /\/slot(?:\/|$)|\/building(?:\/|$)/i.test(location.pathname);
        const currentSlot = String(currentSlotId() || '');
        // A request currently being sent is the only pending state that must
        // serialize the whole scheduler. Verification is different: it must
        // not freeze unrelated tasks while waiting for a building to finish.
        const sending = activeTasks.find(t => t.state === 'sending');
        if (sending) return sending;

        // Verify a submitted/uncertain request immediately when its own page is
        // already open. Otherwise let independent work proceed first.
        const verifyingHere = activeTasks.find(t => {
            if (t.state !== 'verifying-upgrade' || !onBuildingPage ||
                String(t.slotId) !== currentSlot) return false;
            const target = Number(t.targetLevel || t.levelTo);
            const liveLevel = getBuildingLevel();
            const age = now - Number(t.lastSubmitAt || t.verificationStartedAt || 0);
            // Check immediately if the target is already reached. Otherwise,
            // let unrelated tasks run during the normal server-update window.
            return (Number.isInteger(liveLevel) && Number.isInteger(target) && liveLevel >= target) || age >= 45000;
        });
        if (verifyingHere) return verifyingHere;

        // Pending tasks are not ordinary runnable work. Keep them available as
        // a fallback so they can be revisited after independent tasks finish.
        const pendingStates = new Set(['sending', 'submitted', 'verifying-upgrade']);
        const runnable = due.filter(t => !pendingStates.has(t.state));
        const activeRunnable = runnable.filter(t => String(t.villageId) === activeVillage);
        const otherRunnable = runnable.filter(t => String(t.villageId) !== activeVillage);

        if ((settings.taskOrderMode || 'manual') === 'manual') {
            // Preserve manual order among runnable tasks in the active village.
            // A pending verification must not block unrelated work behind it.
            for (const task of activeRunnable) {
                if (task.resourceBlockedUntil && Number(task.resourceBlockedUntil) > now) continue;
                const affordable = taskAffordableInActiveVillage(task, resources);
                if (affordable === false) continue;
                return task;
            }
            const otherVillageTask = otherRunnable.find(task =>
                !task.resourceBlockedUntil || Number(task.resourceBlockedUntil) <= now
            );
            if (otherVillageTask) return otherVillageTask;
        } else {
            // Resource Priority ranks only runnable tasks. Pending requests are
            // never resubmitted or allowed to monopolize the ranking.
            const ranked = activeRunnable
                .filter(t => !t.resourceBlockedUntil || Number(t.resourceBlockedUntil) <= now)
                .map(task => ({ task, cost: taskCost(task) }))
                .filter(x => x.cost && resources && x.cost.every((v, i) => resources[i] >= v))
                .sort((a, b) => taskResourcePressure({ resourceCost: a.cost }, resources) -
                                taskResourcePressure({ resourceCost: b.cost }, resources));
            if (ranked.length) return ranked[0].task;

            const unknownBuilding = activeRunnable.find(t =>
                t.type !== 'troop-training' && !taskCost(t) &&
                (!t.resourceBlockedUntil || Number(t.resourceBlockedUntil) <= now)
            );
            if (unknownBuilding) {
                const isItsPage = onBuildingPage &&
                    String(currentSlotId()) === String(unknownBuilding.slotId) &&
                    activeVillageMatches(unknownBuilding);
                if (isItsPage) {
                    updateTask(unknownBuilding.id, {
                        state: 'waiting for readable building cost',
                        resourceBlockedUntil: now + 120000,
                        resourceCostCheckAt: now
                    });
                    return null;
                }
                return unknownBuilding;
            }

            const otherVillageTask = otherRunnable.find(t =>
                !t.resourceBlockedUntil || Number(t.resourceBlockedUntil) <= now
            );
            if (otherVillageTask) return otherVillageTask;
        }

        // No independent runnable work remains. Revisit pending tasks so their
        // result can be confirmed; this fallback cannot starve normal tasks.
        const pending = due.find(t => pendingStates.has(t.state));
        if (pending) return pending;
        return null;
    }

    function schedulerTick() {
        installApiMonitor();
        if (clearNavigationLockIfArrived()) { setStatus('Waiting for the current task destination to finish loading…'); return; }
        const tasks = getTasks();
        const due = chooseDueTask(tasks);
        if (!due) {
            const hasDue = tasks.some(t => !t.paused && Number(t.when) <= Date.now());
            if (hasDue) {
                setStatus('No task is ready in this village. Checking the next village/task readiness time.');
                if (settings.taskOrderMode === 'resources') scheduleResourceRefresh(tasks);
                else if (settings.refreshMode !== 'off') maybeWaitReload(1200);
            }
            return;
        }

        if (['sending', 'verifying-upgrade'].includes(due.state) && due.type !== 'troop-training') {
            const sameBuildingPage = (/\/slot(?:\/|$)|\/building(?:\/|$)/i.test(location.pathname)) &&
                String(currentSlotId()) === String(due.slotId) && activeVillageMatches(due);
            if (sameBuildingPage) {
                const liveLevel = getBuildingLevel();
                const target = Number(due.targetLevel || due.levelTo);
                if (Number.isInteger(liveLevel) && Number.isInteger(target) && liveLevel >= target) {
                    removeTask(due.id);
                    setStatus('Marketplace/building reached level ' + liveLevel + '. Completed task removed from the queue.');
                    return;
                }
                const age = Date.now() - Number(due.lastSubmitAt || due.verificationStartedAt || 0);
                if (age < 45000) {
                    setStatus('Verifying level ' + (Number.isInteger(target) ? target : '?') + '. No second upgrade request will be sent.');
                    return;
                }
                updateTask(due.id, { state: 'confirmation required', confirmationRequiredAt: Date.now(), observedLevel: liveLevel });
                releaseLock();
                setStatus('Target level is not confirmed. Automatic retry is paused; inspect the building before using Retry.');
                return;
            }
        }

        if (due.type === 'troop-training') {
            const data = getTrainingData();
            const matchesPage = data && String(data.buildingId) === String(due.buildingId) && activeVillageMatches(due);
            if (!matchesPage) {
                if (settings.refreshMode === 'off') { setStatus('Automatic task navigation is disabled. Choose Smart Mode to allow scheduled navigation without page reloads.'); return; }
                if (!acquireLock()) return;
                const target = new URL('/building', location.origin);
                target.searchParams.set('id', due.buildingId);
                target.searchParams.set('newdid', due.villageId);
                beginTaskNavigation(due, target.pathname + target.search, 'opening target training building');
                return;
            }
            executeTrainingTask(due);
            return;
        }

        const onSlotPage = /\/slot(?:\/|$)/i.test(location.pathname) ||
            /\/building(?:\/|$)/i.test(location.pathname);
        const matchesPage = onSlotPage && String(currentSlotId()) === String(due.slotId) && activeVillageMatches(due);
        if (settings.taskOrderMode === 'resources' && matchesPage && !taskCost(due)) {
            updateTask(due.id, {
                state: 'waiting for readable building cost',
                resourceBlockedUntil: Date.now() + 120000,
                resourceCostCheckAt: Date.now()
            });
            setStatus('Cannot read this building cost; skipped for 2 minutes to prevent repeated navigation.');
            return;
        }
        if (!matchesPage) {
            if (settings.refreshMode === 'off') { setStatus('Automatic task navigation is disabled. Choose Smart Mode to allow scheduled navigation without page reloads.'); return; }
            if (!acquireLock()) return;
            const target = new URL('/slot', location.origin);
            target.searchParams.set('id', due.slotId);
            target.searchParams.set('newdid', due.villageId);
            beginTaskNavigation(due, target.pathname + target.search, 'opening target village/building');
            return;
        }
        executeTaskOnCurrentPage(due);
    }

    function init() {
        clearNavigationLockIfArrived();
        if (settings.refreshMode === 'off' || settings.refreshMode === 'smart') {
            nextReloadAt = 0;
            try { sessionStorage.removeItem(NEXT_RELOAD_KEY); } catch (e) {}
            if (window.__TTQ_RESOURCE_REFRESH_TIMER) { clearTimeout(window.__TTQ_RESOURCE_REFRESH_TIMER); window.__TTQ_RESOURCE_REFRESH_TIMER = null; }
            if (window[VILLAGE_WAKE_TIMER_KEY]) { clearTimeout(window[VILLAGE_WAKE_TIMER_KEY]); window[VILLAGE_WAKE_TIMER_KEY] = null; }
            if (window.__TTQ_AUTO_RELOAD_TIMER) { clearTimeout(window.__TTQ_AUTO_RELOAD_TIMER); window.__TTQ_AUTO_RELOAD_TIMER = null; }
        }
        ensurePanel();
        addScheduleButton();
        addTrainingScheduleButton();
        installApiMonitor();
        if (typeof GM_registerMenuCommand === 'function') {
            try {
                GM_registerMenuCommand('Travian Task Queue: show panel', () => {
                    ensurePanel();
                    panel.classList.remove('ttq-collapsed');
                });
                GM_registerMenuCommand('Travian Task Queue: refresh settings', openSettingsDialog);
                GM_registerMenuCommand('Travian Task Queue: clear all scheduled tasks', () => {
                    if (confirm('Delete all Sinix Task Queue tasks for this account on this server?')) {
                        saveTasks([]);
                        releaseLock();
                        setStatus('All scheduled tasks cleared.');
                    }
                });
            } catch (e) {}
        }
        setInterval(schedulerTick, CHECK_MS);
        setTimeout(schedulerTick, 1800);
        if (!nextReloadAt && ['random', 'fixed'].includes(settings.refreshMode) && settings.taskOrderMode !== 'resources') { nextReloadAt = Date.now() + randomReloadInterval(); sessionStorage.setItem(NEXT_RELOAD_KEY, String(nextReloadAt)); }
        setStatus('Travian Task Queue · Sinix Edition v' + VERSION + ' ready. Refresh: ' + refreshModeLabel(settings.refreshMode) + ' · Order: ' + (settings.taskOrderMode || 'manual') + '.');
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
        init();
    }
})();
