/* 字卡模式（双字卡库）
 *  一般：沿用「梦角字卡库」（原本的自定义回复）回你任意输入的讯息，「我的字卡库」不启用。
 *  反向：用户只能从「我的字卡库」发送正式消息；梦角达到系统回合门槛后使用本地字卡库回复。
 *        可再开「梦角掌控屏蔽／分组」与「梦角审批新字卡」，并保留一把作弊钥匙。
 * 梦角字卡库（customReplies）完全不被修改。
 */
(function () {
    'use strict';

    var CFG_KEY = 'rc_cfg_v1', LIB_KEY = 'rc_ulib_v1', RATE_KEY = 'rc_rate_v1';
    var RECYCLE_ID = '__recycle__', RECYCLE_NAME = '回收箱';
    function sessionKey(base) { return typeof window._rcSessionStorageKey === 'function' ? window._rcSessionStorageKey(base) : base; }
    var DEFAULT_PERSONA = '【反向模式互动规则】：\n' +
        '用户从自己的已审批字卡库发送正式消息；达到系统本地随机设定的本轮数量后，由所选回复来源接续对话。幽灵消息不送达、不计数。本地机率、抽取、干预与权限规则均由本地程式执行，不交由 AI 决定。';

    // ───────────── 设定 ─────────────
    function loadCfg() {
        var c = { mode: 'normal', source: 'cards', ctrl: true, approval: true, persona: DEFAULT_PERSONA };
        try {
            var p = JSON.parse(localStorage.getItem(CFG_KEY) || 'null');
            if (p && typeof p === 'object') {
                if (p.mode === 'normal' || p.mode === 'reverse') c.mode = p.mode;
                else if (p.enabled === true) { c.mode = 'reverse'; c.source = 'cards'; } // 旧版设定统一迁移为本地字卡
                if (['cards', 'gemini', 'mixed'].indexOf(p.source) >= 0) c.source = p.source;
                else if (p.source === 'ai') c.source = 'gemini';
                // 梦角掌控与新字卡审批是反向模式的强制规则，旧版关闭值不再沿用。
                c.ctrl = true;
                c.approval = true;
                if (typeof p.persona === 'string' && p.persona.trim()) {
                    c.persona = (p.persona.indexOf('你现在扮演「顾哥」') === 0 || p.persona.indexOf('【本地字卡互动规则】') === 0 || p.persona.indexOf('全程不调用外部模型或网络服务') >= 0) ? DEFAULT_PERSONA : p.persona;
                }
            }
        } catch (e) {}
        return c;
    }
    var cfg = loadCfg();
    function saveCfg() { cfg.ctrl = true; cfg.approval = true; if (['cards','gemini','mixed'].indexOf(cfg.source) < 0) cfg.source = 'cards'; try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch (e) {} }

    function enabled() { return cfg.mode === 'reverse'; }
    function ctrlOn() { return enabled(); }
    // Twitto 梦角机率页沿用控制面板规则：反向模式锁定，当前聊天室作弊钥匙生效时可改
    window._rcTwLocked = function (id) { return enabled() && !(typeof SESSION_ID !== 'undefined' && id === SESSION_ID && cheatOn()); };
    function approvalOn() { return enabled(); }

    // 系统内定回合限制与回复形式机率；仅本地随机，不交由 AI 或用户调整。
    var SYSTEM_REPLY_RULES_KEY = 'rc_system_reply_rules_v1';
    var DREAM_DELETE_PERMISSION_KEY = 'rc_dream_delete_permission_v1';
    function makeSystemReplyRules() {
        // 主字卡固定至少 35%，其余按随机比例分配，四类合计 100%
        var card = 35 + Math.floor(Math.random() * 66), left = 100 - card;
        var cut = [Math.floor(Math.random() * (left + 1)), Math.floor(Math.random() * (left + 1))].sort(function (x, y) { return x - y; });
        return { version: 2, requiredCount: 1 + Math.floor(Math.random() * 3), weights: { card: card, emoji: cut[0], sticker: cut[1] - cut[0], poke: left - cut[1] } };
    }
    function loadSystemReplyRules() {
        var key = sessionKey(SYSTEM_REPLY_RULES_KEY), saved = null;
        try { saved = JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) {}
        if (!saved || saved.version !== 2 || !Number.isInteger(Number(saved.requiredCount)) || Number(saved.requiredCount) < 1 || Number(saved.requiredCount) > 3 || !saved.weights || !(Number(saved.weights.card) >= 35)) {
            saved = makeSystemReplyRules();
            try { localStorage.setItem(key, JSON.stringify(saved)); } catch (e) {}
        }
        var vals = ['card','emoji','sticker','poke'].map(function(k){ return Number(saved.weights[k]); });
        if (vals.some(function(v){ return !Number.isInteger(v) || v < 0 || v > 100; }) || vals.reduce(function(a,b){return a+b;},0) !== 100) {
            saved = makeSystemReplyRules();
            try { localStorage.setItem(key, JSON.stringify(saved)); } catch (e) {}
        }
        return saved;
    }
    function saveSystemReplyRules(value) {
        // 只允许内部随机生成器写入；保留旧调用兼容，但不接受 UI 提交。
        try { localStorage.setItem(sessionKey(SYSTEM_REPLY_RULES_KEY), JSON.stringify(value)); return true; }
        catch (e) { return false; }
    }
    function dreamCanDeleteMessages() {
        try { return localStorage.getItem(sessionKey(DREAM_DELETE_PERMISSION_KEY)) === 'true'; } catch (e) { return false; }
    }
    function setDreamCanDeleteMessages(value) {
        try { localStorage.setItem(sessionKey(DREAM_DELETE_PERMISSION_KEY), value ? 'true' : 'false'); return true; }
        catch (e) { return false; }
    }

    // 反向模式系统回合：正式送达的用户消息累计达到数量后，梦角才开始回复。
    var SYSTEM_ROUND_PROGRESS_KEY = 'rc_system_round_progress_v1';
    var roundProgress = { count: 0, requiredType: null, lastDeliveredType: null, countdownEndsAt: 0, countdownSeconds: 0, countdownRemainingMs: 0 };
    var roundProgressLoaded = false;
    function loadRoundProgressForSession() {
        if (roundProgressLoaded || !(typeof SESSION_ID !== 'undefined' && SESSION_ID)) return;
        try {
            var savedRound = JSON.parse(localStorage.getItem(sessionKey(SYSTEM_ROUND_PROGRESS_KEY)) || 'null');
            if (savedRound && typeof savedRound === 'object') {
                roundProgress.count = Math.max(0, Math.min(19, Math.floor(Number(savedRound.count) || 0)));
                roundProgress.requiredType = ['card','emoji','sticker','poke'].indexOf(savedRound.requiredType) >= 0 ? savedRound.requiredType : null;
                roundProgress.lastDeliveredType = savedRound.lastDeliveredType || null;
                roundProgress.countdownEndsAt = Math.max(0, Number(savedRound.countdownEndsAt) || 0);
                roundProgress.countdownSeconds = Math.max(0, Number(savedRound.countdownSeconds) || 0);
                roundProgress.countdownRemainingMs = Math.max(0, Number(savedRound.countdownRemainingMs) || 0);
            }
        } catch (e) {}
        roundProgressLoaded = true;
    }
    function saveRoundProgress() {
        loadRoundProgressForSession();
        if (!roundProgressLoaded) return;
        try { localStorage.setItem(sessionKey(SYSTEM_ROUND_PROGRESS_KEY), JSON.stringify(roundProgress)); } catch (e) {}
    }
    function availableReplyTypes() {
        var usable = lib && Array.isArray(lib.items) ? lib.items.filter(isUsable) : [];
        return ['card','emoji','sticker','poke'].filter(function (type) {
            return usable.some(function (item) { return item.type === type; });
        });
    }
    function chooseRequiredReplyType() {
        var rules = loadSystemReplyRules(), available = availableReplyTypes();
        var candidates = available.filter(function (type) { return Number(rules.weights[type]) > 0; });
        if (!candidates.length) return null;
        var total = candidates.reduce(function (sum, type) { return sum + Number(rules.weights[type]); }, 0);
        var roll = Math.random() * total;
        for (var i = 0; i < candidates.length; i++) {
            roll -= Number(rules.weights[candidates[i]]);
            if (roll < 0) return candidates[i];
        }
        return candidates[candidates.length - 1];
    }
    function ensureRequiredReplyType() {
        loadRoundProgressForSession();
        if (!roundProgress.requiredType || !availableReplyTypes().includes(roundProgress.requiredType)) {
            roundProgress.requiredType = chooseRequiredReplyType();
            saveRoundProgress();
        }
        return roundProgress.requiredType;
    }
    var roundCountdownTimer = null;
    var takeoverInProgress = false;
    function clearRoundCountdown(clearSaved) {
        if (roundCountdownTimer) clearTimeout(roundCountdownTimer);
        roundCountdownTimer = null;
        if (clearSaved) {
            roundProgress.countdownEndsAt = 0;
            roundProgress.countdownSeconds = 0;
            roundProgress.countdownRemainingMs = 0;
            saveRoundProgress();
        }
    }
    function formatCountdown(ms) {
        var sec = Math.max(0, Math.ceil(ms / 1000));
        return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
    }
    function updateRoundHint() {
        if (!countEl || !enabled()) return;
        var rules = loadSystemReplyRules(), required = ensureRequiredReplyType();
        var names = { card: '主字卡', emoji: 'Emoji', sticker: '表情包', poke: '拍一拍' };
        var base = countEl.getAttribute('data-rc-base') || countEl.textContent.split('　｜　本轮进度 ')[0];
        countEl.setAttribute('data-rc-base', base);
        var hint = '本轮进度 ' + roundProgress.count + '/' + rules.requiredCount +
            (required ? ' · 本则须使用：' + names[required] : ' · 暂无符合机率的可用类型');
        if (roundProgress.countdownEndsAt > Date.now()) hint += ' · 顶号倒计时 ' + formatCountdown(roundProgress.countdownEndsAt - Date.now());
        countEl.textContent = (base ? base + '　｜　' : '') + hint;
    }
    function pickLocalTakeoverReply() {
        // 顶号用的是用户自己的字卡库；无论如何都要代发，没有可用字卡时用内置句子
        var cards = getCards('card').filter(function (c) { return String(c.text || '').trim(); });
        return cards.length ? cards[Math.floor(Math.random() * cards.length)].text : '……我还在想要怎么回你。';
    }
    function systemTakeoverReply() {
        // 同一回合只允许一次接管；倒数计时器、面板刷新与分页恢复可能同时发现逾时。
        if (!enabled() || takeoverInProgress) return false;
        takeoverInProgress = true;
        clearRoundCountdown(true);
        if (window._pendingReplyTimer) { clearTimeout(window._pendingReplyTimer); window._pendingReplyTimer = null; }
        roundProgress.count = 0;
        var nextRoundRules = makeSystemReplyRules();
        saveSystemReplyRules(nextRoundRules);
        roundProgress.requiredType = chooseRequiredReplyType();
        saveRoundProgress();
        var text = pickLocalTakeoverReply();
        try {
            
            replyAuthorized = true;
            addMessage({ id: Date.now() + Math.random(), sender: 'user', text: text, timestamp: new Date(), status: 'sent', favorited: false, note: null, replyTo: null, type: 'normal', systemTakeover: true });
            if (typeof playSound === 'function') playSound('message');
        } finally {
            replyAuthorized = false;
            takeoverInProgress = false;
        }
        hideTyping();
        updateRoundHint();
        window._pendingReplyTimer = setTimeout(function () {
            window._pendingReplyTimer = null;
            if (enabled() && typeof window.simulateReply === 'function') { replyAuthorized = true; window.simulateReply(); }
        }, Number(settings.replyDelayMin) || 3000);
        return true;
    }
    function checkRoundCountdown() {
        if (!enabled() || (!roundProgress.countdownEndsAt && roundProgress.count <= 0)) return;
        if (!roundProgress.countdownEndsAt) { resumeRoundCountdown(); return; }
        if (Date.now() >= Number(roundProgress.countdownEndsAt)) systemTakeoverReply();
    }
    function startRoundCountdown() {
        clearRoundCountdown(false);
        if (!enabled()) return;
        // 本地随机倒计时：沿用既定 3 秒至 2 分钟范围，每轮独立抽取。
        var seconds = 0;
        for (var n = loadSystemReplyRules().requiredCount; n > 0; n--) seconds += 3 + Math.floor(Math.random() * 38);
        roundProgress.countdownSeconds = seconds;
        roundProgress.countdownRemainingMs = seconds * 1000;
        roundProgress.countdownEndsAt = Date.now() + seconds * 1000;
        saveRoundProgress();
        roundCountdownTimer = setTimeout(function () {
            roundCountdownTimer = null;
            if (enabled()) systemTakeoverReply();
        }, seconds * 1000);
        updateRoundHint();
    }
    function resumeRoundCountdown() {
        if (!enabled() || (roundProgress.count <= 0 && !roundProgress.countdownEndsAt && !roundProgress.countdownRemainingMs)) return;
        var remaining = Number(roundProgress.countdownEndsAt) > 0
            ? Number(roundProgress.countdownEndsAt) - Date.now()
            : Number(roundProgress.countdownRemainingMs) || 0;
        if (!Number.isFinite(remaining) || remaining <= 0) {
            if (!roundProgress.countdownEndsAt && !roundProgress.countdownRemainingMs) startRoundCountdown();
            else systemTakeoverReply();
            return;
        }
        clearRoundCountdown(false);
        roundProgress.countdownRemainingMs = remaining;
        roundProgress.countdownEndsAt = Date.now() + remaining;
        saveRoundProgress();
        roundCountdownTimer = setTimeout(function () {
            roundCountdownTimer = null;
            if (enabled()) systemTakeoverReply();
        }, remaining);
        updateRoundHint();
    }
    // 倒计时还在＝轮到用户，梦角不显示输入中、也不发消息
    window._rcUserTurn = function () { return enabled() && roundProgress.countdownEndsAt > Date.now(); };
    window._rcDreamDone = function () {
        if (!enabled()) return;
        loadRoundProgressForSession();
        if (!roundProgress.countdownEndsAt) startRoundCountdown();
    };
    var floatEl = null;
    setInterval(function () {
        if (!floatEl) {
            floatEl = document.createElement('div');
            floatEl.setAttribute('role', 'timer');
            floatEl.style.cssText = 'position:fixed;right:12px;top:calc(env(safe-area-inset-top,0px) + 76px);z-index:900;min-width:56px;padding:8px 12px;border-radius:14px;text-align:center;font:700 24px/1.2 monospace;background:var(--accent-color);color:#fff;box-shadow:0 4px 14px #0004;pointer-events:none;display:none';
            document.body.appendChild(floatEl);
        }
        var left = enabled() && roundProgress.countdownEndsAt ? Math.ceil((roundProgress.countdownEndsAt - Date.now()) / 1000) : 0;
        var home = document.getElementById('ditto-home-screen');
        floatEl.style.display = left > 0 && !(home && home.style.display === 'flex') ? 'block' : 'none';
        if (left > 0) floatEl.textContent = left;
    }, 200);
    // 「允许用户自由输入」每 300 秒随机重抽开或关；作弊钥匙生效时保留手动设置
    setInterval(function () {
        if (!enabled() || cheatOn()) return;
        try {
            var key = sessionKey('rc_system_free_input_next_v1');
            if (Date.now() < Number(localStorage.getItem(key) || 0)) return;
            var on = Math.random() < 0.5;
            if (!setSystemFreeInputEnabled(on)) return;
            localStorage.setItem(key, String(Date.now() + 300000));
            var box = document.getElementById('rc-system-free-input');
            if (box) box.checked = on;
        } catch (e) {}
    }, 1000);
    function registerFormalDelivery(deliveredType) {
        if (!enabled()) return;
        loadRoundProgressForSession();
        var rules = loadSystemReplyRules();
        roundProgress.count += 1;
        roundProgress.lastDeliveredType = deliveredType || 'card';
        // 同一轮内，每送出一则就重新抽一次机率
        rules.weights = makeSystemReplyRules().weights;
        saveSystemReplyRules(rules);
        roundProgress.requiredType = chooseRequiredReplyType();
        var reached = roundProgress.count >= rules.requiredCount;
        if (reached) {
            roundProgress.count = 0;
            rules = makeSystemReplyRules();
            saveSystemReplyRules(rules);
            roundProgress.requiredType = chooseRequiredReplyType();
            clearRoundCountdown(true);
        } else if (!roundProgress.countdownEndsAt) {
            startRoundCountdown();
        }
        saveRoundProgress();
        if (window._pendingReplyTimer) { clearTimeout(window._pendingReplyTimer); window._pendingReplyTimer = null; }
        if (reached) {
            replyAuthorized = true;
            nextSource = 'cards';
            var delay = 3000;
            try { delay = settings.replyDelayMin + Math.random() * (settings.replyDelayMax - settings.replyDelayMin); } catch (e) {}
            window._pendingReplyTimer = setTimeout(function () {
                window._pendingReplyTimer = null;
                if (enabled() && typeof window.simulateReply === 'function') window.simulateReply();
            }, Math.max(0, delay));
        } else {
            hideTyping();
        }
        updateRoundHint();
    }
    window._rcApplySystemReplyRules = function () {
        roundProgress.requiredType = chooseRequiredReplyType();
        var rules = loadSystemReplyRules();
        if (roundProgress.count >= rules.requiredCount) {
            roundProgress.count = 0;
            clearRoundCountdown(true);
            if (window._pendingReplyTimer) { clearTimeout(window._pendingReplyTimer); window._pendingReplyTimer = null; }
            replyAuthorized = true;
            var delay = 3000;
            try { delay = settings.replyDelayMin + Math.random() * (settings.replyDelayMax - settings.replyDelayMin); } catch (e) {}
            window._pendingReplyTimer = setTimeout(function () { window._pendingReplyTimer = null; if (enabled() && typeof window.simulateReply === 'function') window.simulateReply(); }, Math.max(0, delay));
        } else if (roundProgress.count > 0 && !roundProgress.countdownEndsAt) startRoundCountdown();
        saveRoundProgress();
        updateRoundHint();
    };

    // ───────────── 我的字卡库（和梦角字卡库完全分开；四类各有分组与回收箱）─────────────
    var NEWLIB_KEY = 'rc_lib_v2';
    var TYPES = [{ id: 'card', name: '主字卡' }, { id: 'emoji', name: 'Emoji' }, { id: 'sticker', name: '表情包' }, { id: 'poke', name: '拍一拍' }, { id: 'status', name: '用户状态' }];
    var PALETTE = ['#FF6B6B', '#FFA94D', '#FFD43B', '#69DB7C', '#4DABF7', '#9775FA', '#F783AC', '#868E96'];
    function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
    function typeName(t) { var x = TYPES.find(function (y) { return y.id === t; }); return x ? x.name : '字卡'; }
    function normalizeLib(l) {
        var out = { groups: [], items: [] };
        if (l && Array.isArray(l.groups)) {
            out.groups = l.groups.filter(function (g) { return g && g.id && g.name; }).map(function (g) {
                var gt = String(g.type || 'card').toLowerCase();
                if (['text', 'reply', 'main', 'maincard', '主字卡', '字卡', 'userreplies'].indexOf(gt) >= 0) gt = 'card';
                if (['emoji', '表情符号', '表情文字', 'useremojis', 'customemojis'].indexOf(gt) >= 0) gt = 'emoji';
                if (['表情', '表情包', 'stickers', 'userstickers'].indexOf(gt) >= 0) gt = 'sticker';
                if (['pokes', '拍一拍', 'userpokes'].indexOf(gt) >= 0) gt = 'poke';
                if (['statuses', '状态', '用户状态', '用户状态', 'userstatuses'].indexOf(gt) >= 0) gt = 'status';
                return { id: g.id, name: g.name, color: g.color || PALETTE[7], type: gt, disabled: !!g.disabled };
            });
        }
        var src = l && (Array.isArray(l.items) ? l.items :
            (Array.isArray(l.cards) ? l.cards :
            (Array.isArray(l.replies) ? l.replies :
            (Array.isArray(l.mainCards) ? l.mainCards :
            (Array.isArray(l.replyCards) ? l.replyCards :
            (Array.isArray(l.userReplies) ? l.userReplies : []))))));
        function normalizeType(value) {
            var t = String(value || 'card').toLowerCase();
            if (['text', 'reply', 'main', 'maincard', '主字卡', '字卡', 'userreplies'].indexOf(t) >= 0) return 'card';
            if (['emoji', '表情符号', '表情文字', 'useremojis', 'customemojis'].indexOf(t) >= 0) return 'emoji';
            if (['表情', '表情包', 'sticker', 'stickers', 'userstickers'].indexOf(t) >= 0) return 'sticker';
            if (['poke', 'pokes', '拍一拍', 'userpokes'].indexOf(t) >= 0) return 'poke';
            if (['status', 'statuses', '状态', '用户状态', '用户状态', 'userstatuses'].indexOf(t) >= 0) return 'status';
            return ['card', 'emoji', 'sticker', 'poke', 'status'].indexOf(t) >= 0 ? t : 'card';
        }
        (src || []).forEach(function (c) {
            if (typeof c === 'string') c = { text: c, type: 'card' };
            if (!c || typeof c !== 'object') return;
            var text = typeof c.text === 'string' ? c.text : (typeof c.content === 'string' ? c.content : (typeof c.reply === 'string' ? c.reply : (typeof c.value === 'string' ? c.value : '')));
            if (text) out.items.push({ id: c.id || uid(), type: normalizeType(c.type || c.category), text: text, gid: c.gid || '', pgid: c.pgid || '', blocked: !!c.blocked, pblocked: !!c.pblocked });
        });
        // 旧版备份可能把各模块分别存成阵列；逐类恢复，避免所有内容被误归为主字卡。
        var legacyModules = [
            ['userReplies', 'card'], ['customReplies', 'card'], ['userEmojis', 'emoji'], ['customEmojis', 'emoji'],
            ['userStickers', 'sticker'], ['userPokes', 'poke'], ['customPokes', 'poke'],
            ['userStatuses', 'status'], ['customStatuses', 'status']
        ];
        legacyModules.forEach(function (pair) {
            var arr = l && l[pair[0]];
            if (!Array.isArray(arr)) return;
            arr.forEach(function (entry) {
                var text = typeof entry === 'string' ? entry : (entry && (entry.text || entry.content || entry.value || entry.image || entry.src || entry.url));
                if (typeof text !== 'string' || !text) return;
                var normalized = { type: pair[1], text: text };
                if (entry && typeof entry === 'object') Object.assign(normalized, { id: entry.id || uid(), gid: entry.gid || '', pgid: entry.pgid || '', blocked: !!entry.blocked, pblocked: !!entry.pblocked });
                if (!out.items.some(function (it) { return it.type === normalized.type && it.text === normalized.text; })) out.items.push(normalized);
            });
        });
        var ids = new Set(out.groups.map(function (g) { return g.id; }));
        out.items.forEach(function (c) { if (c.gid && c.gid !== RECYCLE_ID && !ids.has(c.gid)) c.gid = ''; });
        return out;
    }
    function loadLibLocal() {
        var best = { groups: [], items: [] };
        // 新版优先；若新版只是空壳，不能遮掉旧版已存在的用户字卡。
        [NEWLIB_KEY, LIB_KEY].forEach(function (key) {
            try {
                var raw = localStorage.getItem(key);
                if (!raw) return;
                var candidate = normalizeLib(JSON.parse(raw));
                if (candidate.items.length > best.items.length ||
                    (candidate.items.length === best.items.length && candidate.groups.length > best.groups.length)) best = candidate;
            } catch (e) {}
        });
        return best;
    }
    var lib = loadLibLocal();
    function getApprovedStickers() {
        return lib.items.filter(function (item) { return item.type === 'sticker' && isUsable(item); }).map(function (item) { return item.text; });
    }
    function getReverseStickerPickerItems() {
        return lib.items.filter(function (item) { return item.type === 'sticker'; }).map(function (item) {
            return { src: item.text, approved: isUsable(item) };
        });
    }
    window.getReverseApprovedStickers = getApprovedStickers;
    window.getReverseStickerPickerItems = getReverseStickerPickerItems;
    function notifyStickerAvailability() {
        try { window.dispatchEvent(new Event('reverse-stickers-updated')); } catch (e) {}
    }
    var hasLF = !!(window.localforage && typeof window.localforage.getItem === 'function');
    function saveLib() {
        if (hasLF) { window.localforage.setItem(NEWLIB_KEY, lib).catch(function () { notify('字卡存不下了，浏览器空间可能不足', 'error', 4000); }); }
        else {
            try { localStorage.setItem(NEWLIB_KEY, JSON.stringify(lib)); }
            catch (e) { notify('字卡存不下了，浏览器空间可能不足', 'error', 4000); }
        }
        notifyStickerAvailability();
    }
    if (hasLF) {
        // 同时检查新版与旧版 IndexedDB 资料。旧版有字卡而新版为空时，必须以旧版为准。
        Promise.all([NEWLIB_KEY, LIB_KEY].map(function (key) {
            return window.localforage.getItem(key).catch(function () { return null; });
        })).then(function (values) {
            var best = lib;
            values.forEach(function (value) {
                if (!value) return;
                var candidate = normalizeLib(value);
                if (candidate.items.length > best.items.length ||
                    (candidate.items.length === best.items.length && candidate.groups.length > best.groups.length)) best = candidate;
            });
            lib = best;
            // 将旧版资料迁移到目前使用的主键，保留原始字卡，不碰梦角的 customReplies。
            if (lib.items.length || lib.groups.length) saveLib();
            notifyStickerAvailability();
            try { renderAll(); } catch (e) {}
        }).catch(function () {});
    }
    function groupsOf(type) { return lib.groups.filter(function (g) { return g.type === type; }); }
    function groupById(gid) { return lib.groups.find(function (g) { return g.id === gid; }); }
    function groupName(gid) {
        if (!gid) return '未分组';
        if (gid === RECYCLE_ID) return RECYCLE_NAME;
        var g = groupById(gid);
        return g ? g.name : '未分组';
    }
    function ensureGroup(type, name) {
        name = String(name).trim();
        if (!name || name === RECYCLE_NAME || name === '未分组') return { id: '' };
        var g = groupsOf(type).find(function (x) { return x.name === name; });
        if (!g) { g = { id: uid(), name: name, color: PALETTE[Math.floor(Math.random() * 7)], type: type, disabled: false }; lib.groups.push(g); }
        return g;
    }
    function isUsable(it) {
        if (it.blocked || it.gid === RECYCLE_ID) return false;
        var g = it.gid ? groupById(it.gid) : null;
        return !(g && g.disabled);
    }
    function getCards(type) { // 她现在能用的
        type = type || 'card';
        return lib.items.filter(function (c) { return c.type === type && isUsable(c); }).map(function (c) {
            return { id: c.id, type: c.type, text: c.text, group: groupName(c.gid), key: c.gid || '__none__' };
        });
    }
    function getGroupChips(cards) {
        var map = new Map();
        cards.forEach(function (c) { if (!map.has(c.key)) map.set(c.key, { key: c.key, label: c.group }); });
        var arr = Array.from(map.values());
        arr.sort(function (a, b) { return (a.key === '__none__') - (b.key === '__none__'); });
        return arr;
    }
    function blockedCount() { return lib.items.filter(function (c) { return c.blocked || c.gid === RECYCLE_ID; }).length; }

    // ───────────── 小工具 ─────────────
    function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
    function notify(msg, type, ms) { if (typeof showNotification === 'function') showNotification(msg, type || 'info', ms || 3000); }
    function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
    function partner() { return (typeof settings !== 'undefined' && settings.partnerName) || '梦角'; }
    function inputEl() { return (typeof DOMElements !== 'undefined' && DOMElements.messageInput) || document.getElementById('message-input'); }

    // ───────────── 搜寻：筛出含关键词的字卡 ─────────────
    var STOP = new Set('的了我你是不在就也都和有这那个个吧啊呀吗呢啦哦喔欸'.split(''));
    var PUNCT = /[\s\u3000.,!?;:'"~…、，。！？；：「」『』（）()\[\]【】—\-～·]/;
    function normChar(ch) { return ch.normalize('NFKC').toLowerCase(); }
    function stripQuery(s) {
        var out = '';
        Array.from(String(s)).forEach(function (ch) { var n = normChar(ch); if (!PUNCT.test(n)) out += n; });
        return out;
    }
    function indexText(text) {
        var chars = Array.from(text), ts = '', map = [];
        chars.forEach(function (ch, i) {
            var n = normChar(ch);
            if (PUNCT.test(n)) return;
            for (var k = 0; k < n.length; k++) { ts += n[k]; map.push(i); }
        });
        return { chars: chars, ts: ts, map: map };
    }
    function searchCards(query, pool) { // 相近字推荐（没有完全吻合时才用）
        var qn = stripQuery(query);
        if (!qn) return [];
        var bigrams = new Set();
        for (var i = 0; i < qn.length - 1; i++) bigrams.add(qn.substr(i, 2));
        var qchars = new Set(Array.from(qn).filter(function (c) { return !STOP.has(c); }));
        var results = [];
        pool.forEach(function (card, idx) {
            var it = indexText(card.text), ts = it.ts, strong = 0, score = 0, marked = new Set();
            function markAll(sub) {
                var p = ts.indexOf(sub);
                while (p >= 0) { for (var k = p; k < p + sub.length; k++) if (it.map[k] !== undefined) marked.add(it.map[k]); p = ts.indexOf(sub, p + 1); }
            }
            bigrams.forEach(function (bg) { if (ts.indexOf(bg) >= 0) { strong++; score += 5; markAll(bg); } });
            var hits = 0;
            qchars.forEach(function (c) { if (ts.indexOf(c) >= 0) hits++; });
            score += hits * 1.5;
            var fuzzyOk = qchars.size >= 2 && hits / qchars.size >= 0.6;
            if (!strong && fuzzyOk) qchars.forEach(function (c) { markAll(c); });
            if (strong || fuzzyOk) results.push({ card: card, idx: idx, score: score, marked: marked });
        });
        results.sort(function (a, b) { return (b.score - a.score) || (a.card.text.length - b.card.text.length) || (a.idx - b.idx); });
        return results;
    }
    function filterCards(query, pool) { // 每个关键词（空白或逗号分隔）都要出现在字卡里
        var kws = String(query).split(/[\s\u3000,，、;；]+/).map(stripQuery).filter(Boolean);
        if (!kws.length) return [];
        var out = [];
        pool.forEach(function (card, idx) {
            var it = indexText(card.text), ts = it.ts, marked = new Set(), first = 1e9, ok = true;
            kws.forEach(function (k) {
                var p = ts.indexOf(k);
                if (p < 0) { ok = false; return; }
                first = Math.min(first, p);
                while (p >= 0) { for (var j = p; j < p + k.length; j++) if (it.map[j] !== undefined) marked.add(it.map[j]); p = ts.indexOf(k, p + 1); }
            });
            if (ok) out.push({ card: card, idx: idx, first: first, marked: marked });
        });
        out.sort(function (a, b) { return (a.first - b.first) || (a.card.text.length - b.card.text.length) || (a.idx - b.idx); });
        return out;
    }
    function findCards(query, pool) {
        var list = filterCards(query, pool);
        if (list.length) return { list: list, fuzzy: false };
        return { list: searchCards(query, pool), fuzzy: true };
    }
    function highlight(text, marked) {
        var chars = Array.from(text), out = '', open = false;
        chars.forEach(function (ch, i) {
            var m = marked && marked.has(i);
            if (m && !open) { out += '<mark>'; open = true; }
            if (!m && open) { out += '</mark>'; open = false; }
            out += esc(ch);
        });
        if (open) out += '</mark>';
        return out;
    }

    // ───────────── 样式 ─────────────
    function injectStyles() {
        if (document.getElementById('rc-styles')) return;
        var s = document.createElement('style');
        s.id = 'rc-styles';
        s.textContent = [
            '.rc-panel{position:absolute;left:0;right:0;bottom:100%;display:none;flex-direction:column;max-height:46vh;background:var(--secondary-bg,#fff);border-top:1px solid var(--border-color,#ebebeb);border-radius:16px 16px 0 0;box-shadow:0 -8px 28px rgba(0,0,0,.14);font-family:var(--font-family,inherit);z-index:3;}',
            '.rc-panel.open{display:flex;}',
            '.rc-head{display:flex;align-items:center;gap:6px;padding:10px 10px 6px 12px;}',
            '.rc-chips{flex:1;display:flex;gap:6px;overflow-x:auto;-webkit-overflow-scrolling:touch;scrollbar-width:none;}',
            '.rc-chips::-webkit-scrollbar{display:none;}',
            '.rc-chip{flex:0 0 auto;padding:5px 11px;border-radius:16px;border:1px solid var(--border-color,#ebebeb);background:var(--primary-bg,#f9f9f9);color:var(--text-secondary,#7a7a7a);font-size:12px;font-family:inherit;cursor:pointer;}',
            '.rc-chip.on{background:var(--accent-color,#c5a47e);border-color:var(--accent-color,#c5a47e);color:#fff;font-weight:700;}',
            '.rc-close,.rc-key{flex:0 0 auto;width:30px;height:30px;border:none;border-radius:50%;background:transparent;color:var(--text-secondary,#7a7a7a);cursor:pointer;font-size:14px;}',
            '.rc-key{font-size:15px;opacity:.7;}',
            '.rc-key.on{opacity:1;background:rgba(var(--accent-color-rgb,197,164,126),.25);}',
            '.rc-sub{display:flex;align-items:center;justify-content:space-between;padding:0 14px 6px;font-size:11.5px;color:var(--text-secondary,#7a7a7a);}',
            '.rc-draw{border:1px solid var(--border-color,#ebebeb);background:var(--primary-bg,#f9f9f9);color:var(--text-primary,#1a1a1a);border-radius:14px;padding:3px 10px;font-size:11.5px;font-family:inherit;cursor:pointer;}',
            '.rc-draw.on{border-color:var(--accent-color,#c5a47e);color:var(--accent-color,#c5a47e);font-weight:700;}',
            '.rc-list{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:0 10px 10px;display:flex;flex-direction:column;gap:6px;min-height:60px;}',
            '.rc-item{padding:9px 12px;border-radius:12px;background:var(--primary-bg,#f9f9f9);border:1.5px solid transparent;color:var(--text-primary,#1a1a1a);font-size:14px;line-height:1.5;cursor:pointer;word-break:break-word;}',
            '.rc-item.sel{border-color:var(--accent-color,#c5a47e);background:rgba(var(--accent-color-rgb,197,164,126),.12);}',
            '.rc-item .tag{display:block;font-size:10.5px;margin-bottom:2px;font-weight:700;color:var(--accent-color,#c5a47e);}',
            '.rc-item mark{background:rgba(var(--accent-color-rgb,197,164,126),.35);color:inherit;border-radius:3px;padding:0 1px;}',
            '.rc-empty{padding:18px 8px;text-align:center;font-size:12.5px;color:var(--text-secondary,#7a7a7a);line-height:1.6;}',
            '.rc-more{align-self:center;border:none;background:transparent;color:var(--accent-color,#c5a47e);font-size:12px;padding:6px 12px;cursor:pointer;font-family:inherit;}',
            '.rc-sel{display:none;align-items:center;gap:8px;padding:8px 12px;border-top:1px solid var(--border-color,#ebebeb);font-size:12.5px;color:var(--text-primary,#1a1a1a);}',
            '.rc-sel.show{display:flex;}',
            '.rc-sel b{flex:0 0 auto;color:var(--accent-color,#c5a47e);}',
            '.rc-sel span{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
            '.rc-sel button{flex:0 0 auto;border:none;background:transparent;color:var(--text-secondary,#7a7a7a);font-size:12px;cursor:pointer;font-family:inherit;}',
            '#rc-toggle-btn.rc-on{color:var(--accent-color,#c5a47e);background:rgba(var(--accent-color-rgb,197,164,126),.15);}',
            '.rc-overlay{position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.55);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:16px;}',
            '.rc-sheet{width:100%;max-width:420px;max-height:88vh;overflow-y:auto;background:var(--secondary-bg,#fff);color:var(--text-primary,#1a1a1a);border-radius:20px;padding:20px;box-shadow:0 24px 70px rgba(0,0,0,.4);font-family:var(--font-family,inherit);}',
            '.rc-sheet h3{margin:0 0 4px;font-size:16px;}',
            '.rc-sheet .lead{margin:6px 0 0;font-size:12px;line-height:1.6;color:var(--text-secondary,#7a7a7a);}',
            '.rc-sheet label.f,.rc-sheet .sec{display:block;margin:14px 0 6px;font-size:12px;font-weight:700;color:var(--text-secondary,#7a7a7a);}',
            '.rc-sheet .in{width:100%;box-sizing:border-box;padding:10px 12px;border:1.5px solid var(--border-color,#ebebeb);border-radius:12px;background:var(--primary-bg,#f9f9f9);color:var(--text-primary,#1a1a1a);font-size:14px;font-family:inherit;outline:none;}',
            '.rc-sheet textarea.in{height:110px;resize:vertical;line-height:1.5;}',
            '.rc-sheet .sw{display:flex;align-items:center;justify-content:space-between;margin-top:10px;padding:12px 14px;border-radius:14px;background:var(--primary-bg,#f9f9f9);font-size:14px;font-weight:700;}',
            '.rc-sheet .sw input{width:20px;height:20px;accent-color:var(--accent-color,#c5a47e);}',
            '.rc-sheet .row{display:flex;gap:8px;margin-top:12px;}',
            '.rc-sheet .btn{flex:1;padding:11px;border-radius:12px;border:1px solid var(--border-color,#ebebeb);background:var(--primary-bg,#f9f9f9);color:var(--text-primary,#1a1a1a);font-size:14px;font-family:inherit;cursor:pointer;}',
            '.rc-sheet .btn.p{background:var(--accent-color,#c5a47e);border-color:var(--accent-color,#c5a47e);color:#fff;font-weight:700;}',
            '.rc-sheet .st{min-height:1.2em;margin-top:8px;font-size:12px;line-height:1.5;color:var(--text-secondary,#7a7a7a);word-break:break-word;}',
            '.rc-seg{display:flex;gap:6px;margin-top:8px;}',
            '.rc-seg button{flex:1;padding:10px;border-radius:12px;border:1px solid var(--border-color,#ebebeb);background:var(--primary-bg,#f9f9f9);color:var(--text-primary,#1a1a1a);font-size:13px;font-family:inherit;cursor:pointer;}',
            '.rc-seg button.on{background:var(--accent-color,#c5a47e);border-color:var(--accent-color,#c5a47e);color:#fff;font-weight:700;}',
            '.rc-detail.rc-compact{padding:7px 10px;margin:5px 0;} .rc-detail.rc-compact .rc-value-row{padding:4px 0;} .rc-switch{display:inline-flex;align-items:center;gap:8px;cursor:pointer;margin:5px 0;} .rc-switch input{position:absolute;opacity:0;pointer-events:none;} .rc-switch-track{position:relative;display:inline-block;width:38px;height:21px;border-radius:99px;background:#b7b7b7;transition:background .15s;} .rc-switch-track:after{content:"";position:absolute;top:3px;left:3px;width:15px;height:15px;border-radius:50%;background:#fff;transition:transform .15s;} .rc-switch input:checked+.rc-switch-track{background:var(--accent-color,#c5a47e);} .rc-switch input:checked+.rc-switch-track:after{transform:translateX(17px);} .rc-switch input:disabled+.rc-switch-track{opacity:.6;cursor:not-allowed;} .rc-switch em{font-style:normal;font-size:11px;color:var(--text-secondary,#7a7a7a);} .rc-subpage-link{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:10px;padding:13px 14px;border:1px solid var(--border-color,#ebebeb);border-radius:13px;background:var(--primary-bg,#f9f9f9);cursor:pointer;} .rc-subpage-link span{display:flex;flex-direction:column;gap:4px;} .rc-subpage-link strong{font-size:13.5px;} .rc-subpage-link small{font-size:11.5px;color:var(--text-secondary,#7a7a7a);} .rc-subpage-link b{font-size:22px;color:var(--text-secondary,#7a7a7a);font-weight:400;} .rc-permission-toggle{display:flex;align-items:center;gap:9px;margin:9px 0;font-size:12px;cursor:pointer;} .rc-permission-toggle input{width:18px;height:18px;accent-color:var(--accent-color,#c5a47e);} .rc-permission-toggle span{font-weight:500;} .rc-subhead{display:flex;align-items:center;gap:10px;margin-bottom:12px;} .rc-subhead button{border:0;background:transparent;color:var(--accent-color,#c5a47e);font-size:13px;padding:4px 0;cursor:pointer;} .rc-subhead strong{font-size:15px;} .rc-detail{padding:11px 12px;margin:8px 0;border-radius:12px;background:var(--primary-bg,#f9f9f9);font-size:12.5px;line-height:1.6;} .rc-detail strong{display:block;margin-bottom:3px;font-size:13px;} .rc-detail small{display:block;color:var(--text-secondary,#7a7a7a);font-size:11.5px;} .rc-value-row{display:flex;justify-content:space-between;gap:12px;padding:9px 0;border-bottom:1px solid var(--border-color,#ebebeb);font-size:12.5px;} .rc-value-row:last-child{border-bottom:0;} .rc-value-row b{white-space:nowrap;} .rc-subpage-note{font-size:11.5px;line-height:1.6;color:var(--text-secondary,#7a7a7a);margin:10px 0 0;} .rc-interference-marker{display:inline-block;margin-top:5px;padding:2px 7px;border-radius:7px;background:rgba(197,164,126,.16);color:var(--accent-color,#c5a47e);font-size:10px;line-height:1.5;user-select:none;} .rc-interference-body{word-break:break-word;} .message:has(.rc-interference-marker){cursor:default;}',
            '.rl-folder{border:1px solid var(--border-color,#ebebeb);border-radius:12px;margin-bottom:8px;background:var(--primary-bg,#f9f9f9);}',
            '.rl-folder summary{cursor:pointer;padding:10px 12px;display:flex;justify-content:space-between;font-size:13.5px;font-weight:700;}',
            '.rl-folder summary small{font-weight:400;color:var(--text-secondary,#7a7a7a);}',
            '.rl-row{display:flex;gap:6px;align-items:flex-start;padding:8px 12px;border-top:1px solid var(--border-color,#ebebeb);font-size:13px;line-height:1.45;}',
            '.rl-row .t{flex:1;min-width:0;word-break:break-word;}',
            '.rl-row .t.off{opacity:.4;text-decoration:line-through;}',
            '.rl-row .t input{width:100%;box-sizing:border-box;padding:6px 8px;border:1.5px solid var(--accent-color,#c5a47e);border-radius:8px;background:var(--secondary-bg,#fff);color:inherit;font-size:13px;font-family:inherit;}',
            '.rl-b{flex:0 0 auto;min-width:28px;height:28px;border:1px solid var(--border-color,#ebebeb);border-radius:8px;background:transparent;color:var(--text-secondary,#7a7a7a);font-size:13px;cursor:pointer;font-family:inherit;}',
            '.rl-b.lk{opacity:.3;filter:grayscale(1);}',
            '.rl-b.on{background:var(--accent-color,#c5a47e);border-color:var(--accent-color,#c5a47e);color:#fff;}',
            '.rl-b.cheat{outline:2px solid var(--accent-color,#c5a47e);}',
            '.rl-b.danger.armed{background:#ef4444;border-color:#ef4444;color:#fff;}',
            '.rl-del{display:block;width:100%;border:none;border-top:1px solid var(--border-color,#ebebeb);background:none;color:#e07a7a;padding:9px;font-size:12px;cursor:pointer;font-family:inherit;}'
            ,
            '.cs-panel.rc-slock>*:not(.rc-banner){pointer-events:none;opacity:.45;filter:grayscale(.4);}',
            '.rc-banner{margin:0 0 12px;padding:10px 12px;border-radius:12px;background:rgba(var(--accent-color-rgb,197,164,126),.14);color:var(--text-primary,#1a1a1a);font-size:12px;line-height:1.6;}',
            '.rc-nm-cur{font-size:12px;color:var(--text-secondary,#7a7a7a);margin:4px 0 8px;}',
            '.rc-nm-chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;}',
            '.rc-nm-chip{display:inline-flex;align-items:center;gap:5px;padding:5px 8px;border-radius:14px;border:1px solid var(--border-color,#ebebeb);background:var(--primary-bg,#f9f9f9);color:var(--text-primary,#1a1a1a);font-size:12.5px;}',
            '.rc-nm-chip button{border:0;background:transparent;color:inherit;font-size:12px;cursor:pointer;padding:0 2px;} .rc-nm-chip button:disabled{opacity:.35;cursor:not-allowed;} .rc-nm-add button:disabled{opacity:.4;cursor:not-allowed;} .rc-nm-add input:disabled{opacity:.55;cursor:not-allowed;}',
            '.rc-nm-chip.on{background:var(--accent-color,#c5a47e);border-color:var(--accent-color,#c5a47e);color:#fff;font-weight:700;}',
            '.rc-nm-add{display:flex;gap:6px;}',
            '.rc-nm-add input{flex:1;min-width:0;padding:9px 12px;border:1.5px solid var(--border-color,#ebebeb);border-radius:12px;background:var(--primary-bg,#f9f9f9);color:var(--text-primary,#1a1a1a);font-size:13px;font-family:inherit;outline:none;}',
            '.rc-nm-add button{padding:9px 14px;border:none;border-radius:12px;background:var(--accent-color,#c5a47e);color:#fff;font-size:13px;font-family:inherit;cursor:pointer;}',
            '.rc-list.rc-grid{flex-direction:row;flex-wrap:wrap;align-content:flex-start;}',
            '.rc-grid .rc-stk{width:calc(25% - 5px);padding:4px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;}',
            '.rc-stk img{max-width:100%;max-height:64px;border-radius:8px;display:block;}',
            '.rc-user-lib-panel{display:none;flex:1;min-height:0;flex-direction:column;overflow:hidden;padding:0 16px 14px;box-sizing:border-box;}',
            '.rc-user-lib-panel #rl-tools,.rc-user-lib-panel #rl-search-wrap,.rc-user-lib-panel #rl-pills,.rc-user-lib-panel #rl-batch{flex-shrink:0;}',
            '.rc-user-lib-panel .reply-toolbar{display:flex;align-items:center;gap:8px;padding:10px 20px;background:var(--secondary-bg);border-bottom:1px solid var(--border-color);flex-shrink:0;}',
            '.rc-user-lib-panel .search-input-line{display:flex;align-items:center;gap:8px;padding:8px 15px;border-bottom:1px solid var(--border-color);flex-shrink:0;}',
            '.rc-user-lib-panel .search-input-line input{flex:1;min-width:0;padding:7px 12px;border:1.5px solid var(--border-color);border-radius:10px;background:var(--secondary-bg);color:var(--text-primary);font-size:13px;font-family:inherit;outline:none;}',
            '.rc-user-lib-panel .content-list-area{flex:1;min-height:0;height:0;overflow-y:auto!important;padding:15px 15px 80px;background:var(--primary-bg);}',
            '.rc-user-lib-panel .rl-pills{padding:8px 15px 0;margin:0;}',
            '.rc-user-lib-panel .rl-batch{margin:8px 15px 0;}',
            '@media(max-width:600px){.rc-user-lib-panel{padding:0 10px 10px;}.rc-backup-pop{right:-4px;}}',
            '.rc-backup-menu{position:relative;display:inline-flex;flex:0 0 auto;}',
            '.rc-backup-pop{position:absolute;right:0;top:calc(100% + 6px);z-index:100002;min-width:230px;padding:12px;border:1px solid var(--border-color,#ebebeb);border-radius:14px;background:var(--secondary-bg,#fff);box-shadow:0 12px 32px rgba(0,0,0,.2);display:flex;flex-direction:column;gap:8px;}',
            '.rc-backup-pop[hidden]{display:none;}',
            '.rc-backup-pop label{font-size:12px;color:var(--text-secondary,#777);}',
            '.rc-backup-pop select{display:block;width:100%;margin-top:5px;padding:8px;border:1px solid var(--border-color,#ddd);border-radius:9px;background:var(--primary-bg,#fff);color:var(--text-primary,#222);}',
            '.rc-backup-actions{display:flex;gap:6px;}',
            '.rc-backup-trigger{width:34px;min-width:34px;height:34px;padding:0!important;display:inline-flex;align-items:center;justify-content:center;font-size:18px!important;line-height:1;} ',
            '.rc-backup-actions button{flex:1;padding:9px 6px;border:1px solid var(--border-color,#ddd);border-radius:9px;background:var(--primary-bg,#fff);color:var(--text-primary,#222);font:inherit;font-size:12px;cursor:pointer;}',
            '.rl-top{display:flex;align-items:center;justify-content:space-between;}',
            '.rl-x{border:none;background:transparent;font-size:18px;color:var(--text-secondary,#7a7a7a);cursor:pointer;}',
            '.rl-pills{display:flex;gap:6px;overflow-x:auto;margin-top:10px;padding-bottom:2px;scrollbar-width:none;}',
            '.rl-pill{flex:0 0 auto;display:inline-flex;align-items:center;gap:5px;padding:5px 11px;border-radius:16px;border:1px solid var(--border-color,#ebebeb);background:var(--primary-bg,#f9f9f9);color:var(--text-secondary,#7a7a7a);font-size:12px;font-family:inherit;cursor:pointer;}',
            '.rl-pill.on{background:rgba(var(--accent-color-rgb,197,164,126),.16);border-color:var(--accent-color,#c5a47e);color:var(--accent-color,#c5a47e);font-weight:700;}',
            '.rl-pill i{width:7px;height:7px;border-radius:50%;display:inline-block;}',
            '.rl-pill small{opacity:.7;}',
            '.rl-batch{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:10px;padding:8px 10px;border-radius:12px;background:rgba(var(--accent-color-rgb,197,164,126),.08);}',
            '.rl-batch button{padding:6px 10px;border-radius:10px;border:1px solid var(--border-color,#ebebeb);background:var(--secondary-bg,#fff);color:var(--text-primary,#1a1a1a);font-size:12px;font-family:inherit;cursor:pointer;}',
            '.rl-batch span{font-size:12px;color:var(--text-secondary,#7a7a7a);margin-left:auto;}',
            '.rl-img{width:44px;height:44px;object-fit:cover;border-radius:8px;display:block;}',
            '.rl-row input[type=checkbox]{width:18px;height:18px;margin-top:2px;accent-color:var(--accent-color,#c5a47e);flex:0 0 auto;}',
            '.rc-sheet .btn.d{color:#ef4444;border-color:#ef4444;}',
            '.rl-sw{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;}',
            '.rl-sw i{width:28px;height:28px;border-radius:50%;cursor:pointer;border:3px solid transparent;box-sizing:border-box;}',
            '.rl-sw i.on{border-color:var(--text-primary,#1a1a1a);}',
            '.rl-grow{display:flex;gap:6px;padding:8px 12px;border-top:1px solid var(--border-color,#ebebeb);}',
            '.rl-grow button{flex:1;padding:8px 4px;border-radius:10px;border:1px solid var(--border-color,#ebebeb);background:var(--secondary-bg,#fff);color:var(--text-primary,#1a1a1a);font-size:12.5px;font-family:inherit;cursor:pointer;}',
            '.rl-grow button.d{color:#ef4444;}',
            '.rl-grow button.lk{opacity:.3;filter:grayscale(1);}'
        ].join('');
        document.head.appendChild(s);
    }

    // ───────────── 搜寻面板（反向模式的输入框）─────────────
    var ui = { open: false, type: 'card', group: '__all__', selected: null, shown: 40, draw: false, hand: [] };
    var sentMap = new Map();
    var panel, chipsEl, typesEl, listEl, countEl, drawBtn, selBar, selText, toggleBtn, keyBtn;

    function buildPanel() {
        var wrap = document.querySelector('.input-area-wrapper');
        if (!wrap || document.getElementById('rc-panel')) return;
        panel = document.createElement('div');
        panel.id = 'rc-panel';
        panel.className = 'rc-panel';
        panel.innerHTML =
            '<div class="rc-head"><div class="rc-chips" id="rc-types"></div>' +
            '<button class="rc-key" id="rc-key-btn" type="button" title="作弊钥匙" style="display:none">🗝</button>' +
            '<button class="rc-close" id="rc-close" type="button" aria-label="收起"><i class="fas fa-chevron-down"></i></button></div>' +
            '<div class="rc-head" style="padding-top:0"><div class="rc-chips" id="rc-chips"></div></div>' +
            '<div class="rc-sub"><span id="rc-count"></span><button class="rc-draw" id="rc-draw" type="button">🎲 抽牌</button></div>' +
            '<div class="rc-list" id="rc-list"></div>' +
            '<div class="rc-sel" id="rc-sel"><b>已选</b><span id="rc-sel-text"></span><button id="rc-unsel" type="button">取消</button></div>';
        wrap.insertBefore(panel, wrap.firstChild);
        typesEl = panel.querySelector('#rc-types');
        chipsEl = panel.querySelector('#rc-chips');
        listEl = panel.querySelector('#rc-list');
        countEl = panel.querySelector('#rc-count');
        drawBtn = panel.querySelector('#rc-draw');
        selBar = panel.querySelector('#rc-sel');
        selText = panel.querySelector('#rc-sel-text');
        keyBtn = panel.querySelector('#rc-key-btn');

        panel.querySelector('#rc-close').addEventListener('click', function () { setOpen(false); });
        keyBtn.addEventListener('click', function () { toggleCheat(); });
        panel.querySelector('#rc-unsel').addEventListener('click', function () { ui.selected = null; render(); });
        drawBtn.addEventListener('click', function () {
            ui.draw = !ui.draw || !!currentQuery();
            if (currentQuery()) { var ta = inputEl(); if (ta) ta.value = ''; }
            if (ui.draw) drawHand();
            render();
        });
        typesEl.addEventListener('click', function (e) {
            var b = e.target.closest('.rc-chip'); if (!b) return;
            var pickedType = b.getAttribute('data-ty');
            if (enabled() && pickedType !== 'status') {
var requiredType = ensureRequiredReplyType();
if (!requiredType) { notify('目前没有符合系统机率设置的已审批内容，暂时无法发送。', 'warning', 2800); return; }
                if (requiredType && pickedType !== requiredType) {
                    var names = { card: '主字卡', emoji: 'Emoji', sticker: '表情包', poke: '拍一拍' };
                    notify('本则系统要求使用「' + names[requiredType] + '」，完成后才会抽取下一种形式。', 'info', 2600);
                    return;
                }
            }
            ui.type = pickedType; ui.group = '__all__'; ui.selected = null; ui.draw = false; ui.shown = 40;
            render();
        });
        chipsEl.addEventListener('click', function (e) {
            var b = e.target.closest('.rc-chip'); if (!b) return;
            ui.group = b.getAttribute('data-k'); ui.shown = 40;
            if (ui.draw) drawHand();
            render();
        });
        listEl.addEventListener('click', function (e) {
            if (e.target.closest('#rc-redraw')) { drawHand(); render(); return; }
            if (e.target.closest('.rc-more')) { ui.shown += 40; render(); return; }
            var it = e.target.closest('.rc-item'); if (!it) return;
            var id = it.getAttribute('data-id');
            ui.selected = getCards(ui.type).find(function (c) { return c.id === id; }) || null;
            render();
        });
    }
    function buildToggleButton() {
        if (document.getElementById('rc-toggle-btn')) return;
        var theme = document.getElementById('theme-toggle');
        if (!theme || !theme.parentNode) return;
        toggleBtn = document.createElement('button');
        toggleBtn.id = 'rc-toggle-btn';
        toggleBtn.type = 'button';
        toggleBtn.className = 'action-btn';
        toggleBtn.title = '反向模式设定';
        toggleBtn.setAttribute('aria-label', '切换至反向模式');
        toggleBtn.innerHTML = '<i class="fas fa-clone"></i>';
        toggleBtn.addEventListener('click', toggleModeDirect);
        theme.parentNode.insertBefore(toggleBtn, theme.nextSibling);
    }
    function injectSettingsItem() {
        var ref = document.getElementById('custom-replies-function');
        if (!ref || document.getElementById('card-mode-function')) return;
        var it = document.createElement('div');
        it.className = 'settings-item';
        it.id = 'card-mode-function';
        it.innerHTML = '<i class="fas fa-clone"></i><span>字卡模式</span><span id="card-mode-label" style="margin-left:auto;font-size:12px;opacity:.6;"></span>';
        it.addEventListener('click', openSheet);
        ref.parentNode.insertBefore(it, ref.nextSibling);
    }

    function currentQuery() { var ta = inputEl(); return ta ? ta.value : ''; }
    function scopeCards() {
        var all = getCards(ui.type);
        return ui.group === '__all__' ? all : all.filter(function (c) { return c.key === ui.group; });
    }
    function drawHand() {
        var arr = scopeCards().slice();
        for (var i = arr.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = arr[i]; arr[i] = arr[j]; arr[j] = t; }
        ui.hand = arr.slice(0, 4);
    }
    function itemHtml(card, marked) {
        var sel = ui.selected && ui.selected.id === card.id ? ' sel' : '';
        if (card.type === 'sticker') return '<div class="rc-item rc-stk' + sel + '" data-id="' + esc(card.id) + '"><img alt="" src="' + esc(card.text) + '"></div>';
        return '<div class="rc-item' + sel + '" data-id="' + esc(card.id) + '"><span class="tag">✦ ' + esc(card.group || '未分组') + '</span>' + highlight(card.text, marked) + '</div>';
    }
    function render() {
        // 自动切到本则系统要求的字卡分页；停在“用户状态”时不打扰
        if (enabled() && ui.type !== 'status') {
            var need = ensureRequiredReplyType();
            if (need && ui.type !== need) { ui.type = need; ui.group = '__all__'; ui.selected = null; ui.draw = false; ui.shown = 40; }
        }
        if (!panel) return;
        var type = ui.type, cards = getCards(type), chips = getGroupChips(cards);
        typesEl.innerHTML = TYPES.map(function (t) { return '<button type="button" class="rc-chip' + (ui.type === t.id ? ' on' : '') + '" data-ty="' + t.id + '">' + t.name + '</button>'; }).join('');
        if (ui.group !== '__all__' && !chips.some(function (c) { return c.key === ui.group; })) ui.group = '__all__';
        var h = '<button type="button" class="rc-chip' + (ui.group === '__all__' ? ' on' : '') + '" data-k="__all__">全部</button>';
        chips.forEach(function (c) { h += '<button type="button" class="rc-chip' + (ui.group === c.key ? ' on' : '') + '" data-k="' + esc(c.key) + '">' + esc(c.label) + '</button>'; });
        chipsEl.innerHTML = h;

        var q = currentQuery(), isStk = type === 'sticker', hasQ = !isStk && !!stripQuery(q), scope = scopeCards(), html = '', count = '';
        listEl.classList.toggle('rc-grid', isStk);
        if (!cards.length) {
            html = '<div class="rc-empty">「我的字卡库」的「' + typeName(type) + '」还没有可用的内容。<br>到「字卡模式」设定 → 管理我的字卡库导入。</div>';
            drawBtn.style.display = 'none';
        } else {
            drawBtn.style.display = '';
            if (hasQ) {
                ui.draw = false;
                var found = findCards(q, scope), res = found.list;
                count = !res.length ? '' : (found.fuzzy ? ('没有完全吻合的，以下是字相近的 ' + res.length + ' 张') : ('筛出 ' + res.length + ' 张含有关键词的内容'));
                if (!res.length) html = '<div class="rc-empty">' + (ui.group === '__all__' ? '这里没有这个词。' : '这个分组里没有这个词，可以切到「全部」再找。') + '<br>换个词、少打几个字试试。</div>';
                else {
                    res.slice(0, ui.shown).forEach(function (r) { html += itemHtml(r.card, r.marked); });
                    if (res.length > ui.shown) html += '<button type="button" class="rc-more">再显示 ' + Math.min(40, res.length - ui.shown) + ' 张</button>';
                }
            } else if (ui.draw) {
                if (!ui.hand.length) drawHand();
                count = '手牌：从' + (ui.group === '__all__' ? '全部' : '这个分组') + '抽 ' + ui.hand.length + ' 张';
                ui.hand.forEach(function (c) { html += itemHtml(c, null); });
                html += '<button type="button" class="rc-more" id="rc-redraw">🔄 换一组牌</button>';
            } else {
                count = '共 ' + scope.length + ' 个' + (isStk ? '，点选一张再发送' : '，输入关键词筛选，或直接往下翻');
                scope.slice(0, ui.shown).forEach(function (c) { html += itemHtml(c, null); });
                if (scope.length > ui.shown) html += '<button type="button" class="rc-more">再显示 ' + Math.min(40, scope.length - ui.shown) + ' 个</button>';
            }
        }
        if (ctrlOn()) { var bc = blockedCount(); if (bc) count += (count ? ' · ' : '') + '被' + partner() + '收走 ' + bc + ' 个'; }
        listEl.innerHTML = html;
        countEl.textContent = count;
        countEl.setAttribute('data-rc-base', count);
        if (enabled()) updateRoundHint();
        drawBtn.classList.toggle('on', ui.draw && !hasQ);
        if (ui.selected) { selBar.classList.add('show'); selText.textContent = ui.selected.type === 'sticker' ? '（表情包）' : ui.selected.text; } else selBar.classList.remove('show');
        syncUi();
    }
    function setOpen(v) {
        ui.open = !!v && enabled();
        if (!panel) return;
        panel.classList.toggle('open', ui.open);
        if (ui.open) render();
    }
    function syncUi() {
        if (keyBtn) { keyBtn.style.display = ctrlOn() ? '' : 'none'; keyBtn.classList.toggle('on', cheatOn()); }
        if (toggleBtn) {
            toggleBtn.classList.toggle('rc-on', enabled());
            toggleBtn.title = enabled() ? '切换至一般模式' : '切换至反向模式';
            toggleBtn.setAttribute('aria-label', toggleBtn.title);
        }
        syncSettingsLock();
        var l = document.getElementById('card-mode-label');
        if (l) l.textContent = enabled() ? '反向' : '一般';
    }
    function toggleModeDirect() {
        cfg.mode = enabled() ? 'normal' : 'reverse';
        saveCfg();
        applyMode();
        if (enabled()) {
            setOpen(true);
            render();
            notify('已切换到反向字卡模式', 'success', 2200);
        } else {
            notify('已切换到一般模式', 'success', 2200);
        }
    }
    function applyMode() {
        loadRoundProgressForSession();
        var ta = inputEl();
        if (ta) ta.placeholder = enabled() ? '搜寻：输入那句话里的词…' : '';
        if (!enabled()) {
            ui.selected = null; ui.draw = false; setOpen(false);
            replyAuthorized = false;
            if (window._pendingReplyTimer) { clearTimeout(window._pendingReplyTimer); window._pendingReplyTimer = null; }
            if (roundCountdownTimer) {
                clearTimeout(roundCountdownTimer); roundCountdownTimer = null;
                roundProgress.countdownRemainingMs = Math.max(0, Number(roundProgress.countdownEndsAt) - Date.now());
                roundProgress.countdownEndsAt = 0;
                saveRoundProgress();
            }
        }
        syncUi();
        if (enabled()) resumeRoundCountdown();
        notifyStickerAvailability();
    }
    function bindInput() {
        var ta = inputEl();
        if (!ta || ta._rcBound) return;
        ta._rcBound = true;
        var composing = false, timer = null;
        function refresh() { if (!enabled()) return; ui.shown = 40; if (!ui.open) setOpen(true); else render(); }
        ta.addEventListener('compositionstart', function () { composing = true; });
        ta.addEventListener('compositionend', function () { composing = false; refresh(); });
        ta.addEventListener('input', function () { if (!enabled() || composing) return; clearTimeout(timer); timer = setTimeout(refresh, 60); });
        ta.addEventListener('focus', function () {
            if (!enabled()) return;
            ta.placeholder = '搜寻：输入那句话里的词…';
            setOpen(true);
        });
    }

    // ───────────── 作弊钥匙 / 梦角掌控 ─────────────
    var CHEAT_KEY = 'rc_cheat_until';
    var CHEAT_CD_KEY = 'rc_cheat_cooldown_until';
    var cheatUntil = 0, cheatCooldownUntil = 0, cheatNote = false, cheatArmed = false, armTimer = null, approvalNote = null, cheatStateLoaded = false;
    function loadCheatStateForSession() {
        if (cheatStateLoaded || !(typeof SESSION_ID !== 'undefined' && SESSION_ID)) return;
        try {
            cheatUntil = parseInt(localStorage.getItem(sessionKey(CHEAT_KEY)) || '0', 10) || 0;
            cheatCooldownUntil = parseInt(localStorage.getItem(sessionKey(CHEAT_CD_KEY)) || '0', 10) || 0;
        } catch (e) {}
        cheatStateLoaded = true;
    }
    function cheatOn() { loadCheatStateForSession(); return Date.now() < cheatUntil; }
    function cheatCooling() { loadCheatStateForSession(); return Date.now() < cheatCooldownUntil; }
    function locked() { return ctrlOn() && !cheatOn(); }
    function setCheat(until) { loadCheatStateForSession(); cheatUntil = until; try { localStorage.setItem(sessionKey(CHEAT_KEY), String(until)); } catch (e) {} }
    function setCheatCooldown(until) { loadCheatStateForSession(); cheatCooldownUntil = until; try { localStorage.setItem(sessionKey(CHEAT_CD_KEY), String(until)); } catch (e) {} }
    function beginCheatCooldown() {
        var waitHours = 0.1 + Math.random() * 47.9;
        setCheatCooldown(Date.now() + Math.round(waitHours * 3600 * 1000));
        return waitHours;
    }
    function remainingCheatCooldown() {
        var ms = Math.max(0, cheatCooldownUntil - Date.now());
        return Math.ceil(ms / 60000);
    }
    function remainingCheatMinutes() {
        var ms = Math.max(0, cheatUntil - Date.now());
        return Math.ceil(ms / 60000);
    }
    function refreshCheatDisplay() {
        var btn = document.getElementById('rc-cheat');
        if (!btn) return;
        btn.textContent = cheatOn()
            ? '🗝 作弊生效中（剩余 ' + remainingCheatMinutes() + ' 分钟；点一下收回）'
            : cheatCooling()
                ? '🗝 冷却中（约 ' + remainingCheatCooldown() + ' 分钟）'
                : '🗝 作弊钥匙';
        btn.disabled = !cheatOn() && cheatCooling();
    }
    // 干预时间：0.5–10 小时；结束后才开始由梦角随机决定的 0.1–48 小时再次使用等待时间。
    function toggleCheat() {
        if (cheatOn()) {
            setCheat(0);
            var waitAfterEarlyEnd = beginCheatCooldown();
            renderAll();
            notify('作弊钥匙已收回。' + partner() + '决定下次可用前需等待 ' + waitAfterEarlyEnd.toFixed(1) + ' 小时。', 'info', 4200);
            return;
        }
        if (cheatCooling()) {
            notify('作弊钥匙仍在冷却中，还需等待约 ' + remainingCheatCooldown() + ' 分钟。', 'warning', 3500);
            return;
        }
        if (!cheatArmed) {
            cheatArmed = true; clearTimeout(armTimer);
            armTimer = setTimeout(function () { cheatArmed = false; }, 4000);
            notify('再按一次，动用作弊钥匙；干预时间由' + partner() + '决定（0.5～10 小时随机）。', 'warning', 3200);
            return;
        }
        cheatArmed = false;
        var cheatHours = 0.5 + Math.random() * 9.5;
        setCheat(Date.now() + Math.round(cheatHours * 3600 * 1000));
        cheatNote = true;
        renderAll();
        notify('作弊钥匙生效：' + partner() + '随机给了你 ' + cheatHours.toFixed(1) + ' 小时干预时间。', 'success', 4500);
    }
    setInterval(function () {
        refreshCheatDisplay();
        if (cheatUntil && !cheatOn()) {
            setCheat(0);
            var waitHours = beginCheatCooldown();
            renderAll();
            if (ctrlOn()) notify('作弊钥匙干预时间结束，控制权回到' + partner() + '手上；下次使用需等待 ' + waitHours.toFixed(1) + ' 小时。', 'info', 5000);
        }
    }, 20000);
    function guard() { // 屏蔽／分组权限检查
        if (!ctrlOn()) return true;
        if (!cheatOn()) { notify('屏蔽与分组的权限现在在' + partner() + '手上。', 'warning', 3200); return false; }
        cheatNote = true;
        return true;
    }

    // ───────────── 聊天设置：功能／节奏／音效维持用户原有控制权 ─────────────
    function syncSettingsLock() {
        ['cs-panel-chat', 'cs-panel-rhythm', 'cs-panel-sound'].forEach(function (id) {
            var pn = document.getElementById(id);
            if (!pn) return;
            pn.classList.remove('rc-slock');
            pn.querySelectorAll(':scope > .rc-banner').forEach(function (b) { b.remove(); });
        });
        syncNamesUi();
    }

    // 昵称：双方候选与审批分开保存；每方每月独立随机安排 0–7 次更换。
    var NAMES_KEY = 'rc_names_v2', NAME_SCHEDULE_KEY = 'rc_name_schedule_v1', USER_NAME_SCHEDULE_KEY = 'rc_user_name_schedule_v1';
    function readSessionJson(key, legacyKey) {
        try {
            var raw = localStorage.getItem(sessionKey(key));
            if (raw) return JSON.parse(raw);
            if (legacyKey) { raw = localStorage.getItem(legacyKey); if (raw) return JSON.parse(raw); }
        } catch (e) {}
        return null;
    }
    function loadNamesForSession() {
        var q = readSessionJson(NAMES_KEY, NAMES_KEY);
        if (q && Array.isArray(q.partner)) {
            if (!Array.isArray(q.user)) q.user = [];
            // 旧版「用户自行审批自己的候选」改为「梦角审批双方候选」。
            if (q.nicknameRulesVersion !== 2) {
                q.user = q.user.map(function (x) {
                    if (!x || x.status === 'rejected') return x;
                    return Object.assign({}, x, { status: 'pending' });
                });
                q.nicknameRulesVersion = 2;
                try { localStorage.setItem(sessionKey(NAMES_KEY), JSON.stringify(q)); } catch (e) {}
            }
            return q;
        }
        // 旧版候选一律迁移为待审批，不直接沿用为可选候选。
        var old = readSessionJson('rc_names_v1', 'rc_names_v1');
        if (old && Array.isArray(old.partner)) return {
            partner: old.partner.map(function (n) { return { id: uid(), name: String(n), status: 'pending' }; }),
            user: [], nicknameRulesVersion: 2
        };
        return { partner: [], user: [], nicknameRulesVersion: 2 };
    }
    var names = loadNamesForSession();
    function saveNames() {
        names.nicknameRulesVersion = 2;
        try {
            var targetKey = sessionKey(NAMES_KEY);
            localStorage.setItem(targetKey, JSON.stringify(names));
            if (targetKey !== NAMES_KEY) localStorage.removeItem(NAMES_KEY);
            localStorage.removeItem('rc_names_v1');
        } catch (e) {}
    }
    if (sessionKey(NAMES_KEY) !== NAMES_KEY && localStorage.getItem(NAMES_KEY) && !localStorage.getItem(sessionKey(NAMES_KEY))) {
        try { localStorage.setItem(sessionKey(NAMES_KEY), JSON.stringify(names)); localStorage.removeItem(NAMES_KEY); } catch (e) {}
    }
    function curName() { return (typeof settings !== 'undefined' && settings.partnerName) || ''; }
    function curUserName() { return (typeof settings !== 'undefined' && settings.myName) || ''; }
    function applyNickname(n) {
        if (typeof settings === 'undefined' || !n) return false;
        settings.partnerName = n;
        document.querySelectorAll('.username[data-role=partner],.partner-name,.contact-name,#partner-name').forEach(function (el) { el.textContent = n; });
        if (typeof throttledSaveData === 'function') throttledSaveData();
        if (typeof updateUI === 'function') { try { updateUI(); } catch (e) {} }
        return true;
    }
    function applyUserNickname(n) {
        if (typeof settings === 'undefined' || !n) return false;
        settings.myName = n;
        var el = document.getElementById('my-name');
        if (el) el.textContent = n;
        if (typeof throttledSaveData === 'function') throttledSaveData();
        if (typeof updateUI === 'function') { try { updateUI(); } catch (e) {} }
        return true;
    }
    function monthKey(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); }
    function ensureNameSchedule(key) {
        var now = new Date(), month = monthKey(now), st = readSessionJson(key, key);
        if (!st || st.month !== month) {
            var count = randInt(0, 7), days = new Set(), maxDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
            var firstEligibleDay = Math.max(1, now.getDate());
            while (days.size < Math.min(count, maxDay - firstEligibleDay + 1)) days.add(randInt(firstEligibleDay, maxDay));
            var times = Array.from(days).map(function (day) {
                return new Date(now.getFullYear(), now.getMonth(), day, randInt(0, 23), randInt(0, 59), randInt(0, 59)).getTime();
            }).sort(function (a, b) { return a - b; });
            st = { month: month, quota: count, used: 0, times: times };
            saveNameSchedule(key, st);
        }
        return st;
    }
    function saveNameSchedule(key, st) { try { var targetKey = sessionKey(key); localStorage.setItem(targetKey, JSON.stringify(st)); if (targetKey !== key) localStorage.removeItem(key); } catch (e) {} }
    function processOneNameSchedule(key, pool, current, apply) {
        var st = ensureNameSchedule(key), now = Date.now();
        if (st.used >= st.quota) return '';
        var due = st.times && st.times[st.used];
        if (!due || now < due) return '';
        var eligible = pool.filter(function (x) { return x && x.status === 'approved' && x.name && x.name !== current; });
        if (!eligible.length) { st.used++; saveNameSchedule(key, st); return ''; }
        var chosen = eligible[randInt(0, eligible.length - 1)].name;
        apply(chosen); st.used++; saveNameSchedule(key, st);
        return chosen;
    }
    function processNicknameSchedule() {
        if (!enabled()) return { partner: '', user: '' };
        return {
            partner: processOneNameSchedule(NAME_SCHEDULE_KEY, names.partner, curName(), applyNickname),
            user: processOneNameSchedule(USER_NAME_SCHEDULE_KEY, names.user, curUserName(), applyUserNickname)
        };
    }
    function makeNameSection(title, current, pool, side) {
        var sec = document.createElement('div');
        var heading = document.createElement('p'); heading.className = 'cs-group-label'; heading.style.marginTop = '10px'; heading.textContent = title; sec.appendChild(heading);
        var cur = document.createElement('div'); cur.className = 'rc-nm-cur'; cur.textContent = '目前使用：' + (current || '未设置'); sec.appendChild(cur);
        var chips = document.createElement('div'); chips.className = 'rc-nm-chips'; sec.appendChild(chips);
        pool.forEach(function (item) {
            var chip = document.createElement('span');
            chip.className = 'rc-nm-chip' + (item.status === 'approved' && item.name === current ? ' on' : '');
            chip.textContent = item.name + ' · ' + (item.status === 'approved' ? '梦角已选入' : item.status === 'rejected' ? '梦角未选' : '待梦角挑选');
            chips.appendChild(chip);
        });
        var add = document.createElement('div'); add.className = 'rc-nm-add';
        var input = document.createElement('input'); input.type = 'text';
        input.placeholder = side === 'partner' ? '添加一个梦角昵称候选…' : '添加一个自己的昵称候选…';
        var button = document.createElement('button'); button.type = 'button'; button.textContent = '加入候选';
        function submit() {
            var value = input.value.trim();
            if (!value) return;
            if (pool.some(function (x) { return x && x.name === value; })) { input.value = ''; return; }
            pool.push({ id: uid(), name: value, status: 'pending' });
            names.nicknameRulesVersion = 2;
            saveNames(); syncNamesUi();
        }
        button.onclick = submit;
        input.onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); submit(); } };
        add.appendChild(input); add.appendChild(button); sec.appendChild(add);
        return sec;
    }
    function syncNamesUi() {
        var pn = document.getElementById('cs-panel-names');
        if (!pn) return;
        var row = pn.querySelector('.cs-name-row'), box = document.getElementById('rc-names');
        if (!ctrlOn()) { if (row) row.style.display = ''; if (box) box.style.display = 'none'; return; }
        if (row) row.style.display = 'none';
        if (!box) { box = document.createElement('div'); box.id = 'rc-names'; pn.appendChild(box); }
        box.style.display = ''; box.innerHTML = '';
        box.appendChild(makeNameSection('梦角昵称候选', curName(), names.partner, 'partner'));
        box.appendChild(makeNameSection('用户昵称候选', curUserName(), names.user, 'user'));
        var hint = document.createElement('p'); hint.className = 'cs-hint';
        hint.textContent = '两组候选均由用户提供；由梦角挑选，替换时机随机决定。';
        box.appendChild(hint);
    }
    function applyNamePoolReview(pool, list) {
        var changed = false;
        (Array.isArray(list) ? list : []).forEach(function (r) {
            if (!r || !r.id || typeof r.approved !== 'boolean') return;
            var item = pool.find(function (x) { return x.id === r.id && x.status === 'pending'; });
            if (!item) return;
            item.status = r.approved ? 'approved' : 'rejected'; changed = true;
        });
        return changed;
    }
    function applyNicknameReview(list) {
        var changed = applyNamePoolReview(names.partner, list);
        if (changed) { saveNames(); syncNamesUi(); }
        return changed;
    }
    function applyUserNicknameReview(list) {
        var changed = applyNamePoolReview(names.user, list);
        if (changed) { saveNames(); syncNamesUi(); }
        return changed;
    }

    // 梦角可调整的设定（白名单）
    var SET_BOOL = { soundEnabled: '提示音总开关', typingIndicatorEnabled: '「正在输入」提示', readReceiptsEnabled: '已读回执', allowReadNoReply: '允许已读不回' };
    var SET_PRESETS = { mySendSoundPreset: 'sound-my-send-preset', partnerMessageSoundPreset: 'sound-partner-message-preset', myPokeSoundPreset: 'sound-my-poke-preset', partnerPokeSoundPreset: 'sound-partner-poke-preset' };
    function presetOptions(k) {
        var el = document.getElementById(SET_PRESETS[k]);
        return el ? Array.from(el.options).map(function (o) { return o.value; }) : [];
    }
    function syncDelaySliders() {
        [['min', settings.replyDelayMin], ['max', settings.replyDelayMax]].forEach(function (q) {
            var sl = document.getElementById('reply-delay-' + q[0] + '-slider'), lb = document.getElementById('reply-delay-' + q[0] + '-value');
            if (sl) sl.value = q[1];
            if (lb) lb.textContent = (q[1] / 1000) + 's';
        });
    }
    function controlText() {
        var pendingPartner = names.partner.filter(function (x) { return x.status === 'pending'; });
        var approvedPartner = names.partner.filter(function (x) { return x.status === 'approved'; });
        var pendingUser = names.user.filter(function (x) { return x.status === 'pending'; });
        var approvedUser = names.user.filter(function (x) { return x.status === 'approved'; });
        function rows(a) { return a.map(function (x) { return x.id + '｜' + x.name; }).join('；') || '（无）'; }
        return '\n\n【双方昵称候选管理】两组昵称候选都由用户添加，你负责挑选。梦角昵称候选待挑选：' + rows(pendingPartner) +
            '。请在 nicknameReview 中回报候选 id 与 approved（true 或 false）。已选入梦角候选：' + rows(approvedPartner) + '。当前梦角昵称：' + curName() + '。' +
            '用户昵称候选待挑选：' + rows(pendingUser) + '。请在 userNicknameReview 中回报候选 id 与 approved（true 或 false）；不得自行创造、替换或直接修改用户昵称。已选入用户候选：' + rows(approvedUser) + '。当前用户昵称：' + curUserName() + '。' +
            '两组候选池、每月 0–7 次随机替换排程彼此独立。你决定哪些候选可用；系统只在各自随机排程触发时，从你已选入的候选中随机挑选，不得指定或提前触发替换时间。用户不能手动选择当前昵称。「功能、节奏、音效」及其他聊天设置由用户自行管理，不要透过 settings 指令修改。';
    }
    function applySettingChanges(list) {
        var done = [], budget = 3;
        if (typeof settings === 'undefined') return done;
        list.forEach(function (it) {
            if (budget <= 0 || !it) return;
            var k = it.key, v = String(it.value);
            if (Object.prototype.hasOwnProperty.call(SET_BOOL, k)) {
                if (v !== 'true' && v !== 'false') return;
                var bv = v === 'true';
                if (!!settings[k] === bv) return;
                settings[k] = bv; done.push(k); budget--;
            } else if (k === 'replyDelayMin' || k === 'replyDelayMax') {
                var num = Math.round(Number(v));
                if (!isFinite(num)) return;
                num = Math.max(1000, Math.min(k === 'replyDelayMin' ? 30000 : 120000, num));
                var mn = k === 'replyDelayMin' ? num : settings.replyDelayMin, mx = k === 'replyDelayMax' ? num : settings.replyDelayMax;
                if (mx < mn) { if (k === 'replyDelayMin') mx = mn; else mn = mx; }
                if (mn === settings.replyDelayMin && mx === settings.replyDelayMax) return;
                settings.replyDelayMin = mn; settings.replyDelayMax = mx; syncDelaySliders(); done.push(k); budget--;
            } else if (SET_PRESETS[k]) {
                if (presetOptions(k).indexOf(v) < 0 || settings[k] === v) return;
                settings[k] = v;
                var el = document.getElementById(SET_PRESETS[k]);
                if (el) el.value = v;
                done.push(k); budget--;
            }
        });
        if (done.length) {
            if (typeof throttledSaveData === 'function') throttledSaveData();
            if (typeof updateUI === 'function') { try { updateUI(); } catch (e) {} }
        }
        return done;
    }
    function applyNicknameDirective() { return processNicknameSchedule(); }

    // ───────────── 梦角审批新字卡 + 不定时重新审核 ─────────────
    function getPartnerMoodKey() {
        try {
            var d = new Date(), dateKey = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
            var today = (window.moodData || {})[dateKey];
            return today && today.partner ? String(today.partner) : 'unrecorded';
        } catch (e) { return 'unrecorded'; }
    }
    function getRate() {
        var mood = getPartnerMoodKey();
        var slot = Math.floor(Date.now() / (6 * 60 * 60 * 1000));
        var st = null;
        try { st = JSON.parse(localStorage.getItem(sessionKey(RATE_KEY)) || 'null'); } catch (e) {}
        if (!st || st.slot !== slot || st.mood !== mood || typeof st.rate !== 'number') {
            // 梦角心情会影响通过率的倾向；同一心情下仍保留随机波动。
            var ranges = {
                happy: [60, 100], excited: [65, 100], peace: [35, 75], sad: [0, 40],
                tired: [10, 50], angry: [0, 30], love: [65, 100], busy: [20, 60],
                sleepy: [15, 55], lonely: [0, 40], cool: [40, 80], cute: [60, 100]
            };
            var range = ranges[mood] || [0, 100];
            st = { slot: slot, mood: mood, rate: range[0] + Math.floor(Math.random() * (range[1] - range[0] + 1)) };
            try { localStorage.setItem(sessionKey(RATE_KEY), JSON.stringify(st)); } catch (e) {}
        }
        return st.rate;
    }
    function randInt(a, b) { return a + Math.floor(Math.random() * (b - a + 1)); }
    function usableCount(type) { return lib.items.filter(function (i) { return i.type === type && isUsable(i); }).length; }
    var fluctNote = null;

    // 新增 → 梦角审批（每个掷骰，没过的进该类的回收箱）
    function addItems(type, entries, defaultGid) {
        var existing = new Set(lib.items.filter(function (c) { return c.type === type; }).map(function (c) { return c.text; }));
        var rate = approvalOn() ? getRate() : null;
        var r = { added: 0, skipped: 0, passed: 0, rejected: [] };
        entries.forEach(function (line) {
            var gid = defaultGid || '', text = line;
            if (type !== 'sticker') {
                var parts = line.split(/｜|\|/);
                if (parts.length > 1 && parts[0].trim() && parts.slice(1).join('｜').trim()) { gid = ensureGroup(type, parts[0]).id; text = parts.slice(1).join('｜').trim(); }
                text = text.trim();
            }
            if (!text || existing.has(text)) { r.skipped++; return; }
            existing.add(text);
            var it = { id: uid(), type: type, text: text, gid: gid, pgid: '', blocked: false, pblocked: false };
            if (rate !== null) {
                if (Math.random() * 100 < rate) r.passed++;
                else { it.pgid = it.gid; it.gid = RECYCLE_ID; it.blocked = true; r.rejected.push(type === 'sticker' ? '（表情包）' : text); }
            }
            lib.items.push(it); r.added++;
        });
        saveLib();
        if (rate !== null && r.added) {
            approvalNote = { passed: r.passed, rejected: r.rejected.slice() };
            var bits = [];
            if (r.passed) bits.push('通过 ' + r.passed + ' 个');
            if (r.rejected.length) bits.push('退回回收箱 ' + r.rejected.length + ' 个');
            notify(partner() + '审批：' + bits.join('，') + '（本日通过率 ' + rate + '%）', r.rejected.length ? 'warning' : 'success', 4200);
        }
        return r;
    }

    // 梦角每日自主管理：每日随机管理总库 10%–33% 的不同内容。
    // 比例、目标数量与执行时间均为内部数据，不显示给用户。
    var DAILY_MANAGEMENT_KEY = 'rc_autonomous_daily_management_v1';
    function localDayKey(date) {
        var d = date || new Date();
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }
    function readDailyPlan() {
        try {
            var p = JSON.parse(localStorage.getItem(DAILY_MANAGEMENT_KEY) || 'null');
            if (p && p.day && Array.isArray(p.tasks)) return p;
        } catch (e) {}
        return null;
    }
    function writeDailyPlan(plan) {
        try { localStorage.setItem(DAILY_MANAGEMENT_KEY, JSON.stringify(plan)); } catch (e) {}
    }
    function shuffleInPlace(arr) {
        for (var i = arr.length - 1; i > 0; i--) {
            var j = Math.floor(Math.random() * (i + 1));
            var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
        }
        return arr;
    }
    function makeDailyPlan() {
        var now = Date.now(), day = localDayKey(new Date(now));
        var total = lib.items.length;
        var ratio = 10 + Math.floor(Math.random() * 24); // 10%–33%，不向用户显示
        var target = total ? Math.min(total, Math.ceil(total * ratio / 100)) : 0;
        var pool = shuffleInPlace(lib.items.slice());
        var span = 24 * 36e5;
        var tasks = pool.slice(0, target).map(function (it) {
            return { id: it.id, at: now + Math.floor(Math.random() * span), done: false };
        }).sort(function (a, b) { return a.at - b.at; });
        var plan = { day: day, until: now + span, total: total, ratio: ratio, target: target, tasks: tasks };
        writeDailyPlan(plan);
        return plan;
    }
    function ensureDailyPlan() {
        var plan = readDailyPlan();
        if (!plan || !plan.until || Date.now() >= plan.until || (!plan.total && lib.items.length)) plan = makeDailyPlan();
        return plan;
    }
    function chooseDailyAction(it) {
        var choices = [];
        if (it.gid === RECYCLE_ID) {
            choices.push('restore');
        } else {
            var targets = groupsOf(it.type).map(function (g) { return g.id; });
            targets.push('');
            if (targets.some(function (gid) { return gid !== (it.gid || ''); })) choices.push('regroup');
            choices.push(it.blocked ? 'unblock' : 'block');
            choices.push('recycle');
        }
        return choices.length ? choices[Math.floor(Math.random() * choices.length)] : null;
    }
    function manageOneItem(it) {
        var action = chooseDailyAction(it);
        if (!action) return false;
        if (action === 'regroup') {
            var targets = groupsOf(it.type).map(function (g) { return g.id; });
            targets.push('');
            targets = targets.filter(function (gid) { return gid !== (it.gid || ''); });
            if (!targets.length) return false;
            it.gid = targets[Math.floor(Math.random() * targets.length)];
            return true;
        }
        if (action === 'block') { it.blocked = true; return true; }
        if (action === 'unblock') { it.blocked = false; return true; }
        if (action === 'recycle') {
            it.pgid = it.gid || '';
            it.pblocked = !!it.blocked;
            it.gid = RECYCLE_ID;
            it.blocked = true;
            return true;
        }
        if (action === 'restore') {
            it.gid = (it.pgid && groupById(it.pgid)) ? it.pgid : '';
            it.blocked = !!it.pblocked;
            it.pgid = '';
            it.pblocked = false;
            return true;
        }
        return false;
    }
    function runDailyManagement() {
        var plan = ensureDailyPlan(), now = Date.now(), changed = false;
        var byId = new Map(lib.items.map(function (it) { return [it.id, it]; }));
        var processed = 0;
        plan.tasks.forEach(function (task) {
            if (processed >= 3 || task.done || task.at > now) return;
            var item = byId.get(task.id);
            if (item) changed = manageOneItem(item) || changed;
            // 每个内容 ID 每日只处理一次；补跑时分批执行，避免长时间离线后集中爆发。
            task.done = true;
            processed++;
        });
        if (changed) { saveLib(); renderAll(); }
        writeDailyPlan(plan);
        return { day: plan.day, target: plan.target, completed: plan.tasks.filter(function (t) { return t.done; }).length };
    }
    // 一般／反向模式都执行。每次只动到期的 1–3 项；离开期间积压的重新散开，不一口气搬完
    function maybeManageDaily() {
        try {
            if (!lib.items.length) return;
            // 离开期间到期的全部补做；整天整天没打开的，最多再补 7 天
            var old = readDailyPlan(), missed = old && old.until ? Math.min(7, Math.max(0, Math.floor((Date.now() - old.until) / 864e5))) : 0;
            var finish = function () { var guard = 0; while (ensureDailyPlan().tasks.some(function (t) { return !t.done && t.at <= Date.now(); }) && guard++ < 2000) runDailyManagement(); };
            if (old && old.until && Date.now() >= old.until) {
                var byId = new Map(lib.items.map(function (it) { return [it.id, it]; }));
                old.tasks.forEach(function (t) { if (!t.done && byId.get(t.id)) manageOneItem(byId.get(t.id)); });
                for (var d = 0; d < missed; d++) makeDailyPlan().tasks.forEach(function (t) { if (byId.get(t.id)) manageOneItem(byId.get(t.id)); });
                makeDailyPlan(); saveLib(); renderAll();
            }
            finish();
        } catch (e) { console.warn(e); }
    }

    window._rcIsReverse = function () { return enabled(); };

// ───────────── 「我的字卡库」管理介面（仿内置自定义字卡库）─────────────
    var rl = { major: 'reply', tab: 'card', filter: 'all', search: '', searchOn: false, batch: false, sel: new Set(), closed: new Set(), shown: {} };
    var userBackupMenu = null;
    function renderAll() { renderLib(); if (panel) render(); syncUi(); }
    function mkOverlay() { var ov = document.createElement('div'); ov.className = 'rc-overlay'; document.body.appendChild(ov); return ov; }
    function mkBtn(label, fn, cls) { var b = document.createElement('button'); b.type = 'button'; b.className = cls || ''; b.textContent = label; b.onclick = fn; return b; }
    function confirmSheet(title, msg, actions) {
        var ov = mkOverlay();
        ov.innerHTML = '<div class="rc-sheet"><h3>' + esc(title) + '</h3><p class="lead">' + esc(msg) + '</p><div class="rl-acts" style="display:flex;flex-direction:column;gap:8px;margin-top:14px"></div></div>';
        var box = ov.querySelector('.rl-acts');
        actions.concat([{ label: '取消' }]).forEach(function (a) {
            box.appendChild(mkBtn(a.label, function () { ov.remove(); if (a.fn) a.fn(); }, 'btn' + (a.cls ? ' ' + a.cls : '')));
        });
        ov.addEventListener('click', function (e) { if (e.target === ov) ov.remove(); });
    }
    function libItems() { return lib.items.filter(function (i) { return i.type === rl.tab; }); }
    function visibleItems() {
        var q = rl.search.trim().toLowerCase();
        return libItems().filter(function (i) {
            if (rl.filter === 'ungrouped' && i.gid) return false;
            if (rl.filter !== 'all' && rl.filter !== 'ungrouped' && i.gid !== rl.filter) return false;
            if (q && rl.tab !== 'sticker' && i.text.toLowerCase().indexOf(q) < 0) return false;
            return true;
        });
    }
    function selectedItems() { return lib.items.filter(function (i) { return rl.sel.has(i.id); }); }
    function releaseFromRecycle(it, gid) { // 恢复时还原进入回收箱前的屏蔽状态
        if (it.gid === RECYCLE_ID) { it.blocked = !!it.pblocked; it.pgid = ''; it.pblocked = false; }
        it.gid = gid;
    }

    var USER_BACKUP_MODULES = [
        { key: 'userReplies', type: 'card', label: '主字卡' },
        { key: 'userEmojis', type: 'emoji', label: 'Emoji 库' },
        { key: 'userStickers', type: 'sticker', label: '表情包' },
        { key: 'userPokes', type: 'poke', label: '拍一拍' },
        { key: 'userStatuses', type: 'status', label: '用户状态' }
    ];
    function showUserTransferSheet(title, subtitle, modules, showMode, onConfirm, onCancel) {
        var ov = mkOverlay();
        ov.innerHTML = '<div class="rc-sheet" style="max-height:90vh;overflow:auto">' +
            '<h3>' + esc(title) + '</h3><p class="lead">' + esc(subtitle) + '</p>' +
            '<div class="rc-transfer-modules" style="display:flex;flex-direction:column;gap:8px;margin-top:14px"></div>' +
            (showMode ? '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px;border:1px solid var(--border-color);border-radius:12px;margin-top:12px"><span>导入方式</span><div style="display:flex;gap:12px"><label><input type="radio" name="rc-user-import-mode" value="merge" checked> 追加</label><label><input type="radio" name="rc-user-import-mode" value="overwrite"> 覆盖</label></div></div>' : '') +
            '<div class="rl-acts" style="display:flex;gap:8px;margin-top:14px"><button type="button" class="btn" data-cancel="1">取消</button><button type="button" class="btn primary" data-confirm="1">确认</button></div></div>';
        var box = ov.querySelector('.rc-transfer-modules');
        modules.forEach(function (m) {
            var row = document.createElement('label');
            row.style.cssText = 'display:flex;align-items:center;gap:10px;padding:12px;border:1px solid var(--border-color);border-radius:12px;background:var(--primary-bg);cursor:pointer';
            var cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = true; cb.value = m.type; cb.style.accentColor = 'var(--accent-color)';
            var desc = document.createElement('span'); desc.style.flex = '1'; desc.textContent = m.label;
            var count = document.createElement('small'); count.style.color = 'var(--text-secondary)'; count.textContent = String(m.count || 0) + ' 条';
            row.appendChild(cb); row.appendChild(desc); row.appendChild(count); box.appendChild(row);
        });
        ov.querySelector('[data-cancel]').onclick = function () { ov.remove(); if (onCancel) onCancel(); };
        ov.querySelector('[data-confirm]').onclick = function () {
            var selected = Array.from(box.querySelectorAll('input[type="checkbox"]:checked')).map(function (el) { return el.value; });
            if (!selected.length) { notify('请至少选择一个模块', 'warning'); return; }
            var modeEl = ov.querySelector('input[name="rc-user-import-mode"]:checked');
            ov.remove(); onConfirm(selected, modeEl ? modeEl.value : 'export');
        };
        ov.addEventListener('click', function (e) { if (e.target === ov) ov.remove(); });
    }
    function currentUserLibrarySnapshot() {
        return (async function () {
            var snapshot = hasLF ? await window.localforage.getItem(NEWLIB_KEY).catch(function () { return null; }) : null;
            return normalizeLib(snapshot || lib);
        })();
    }
    async function exportUserLibrary() {
        var snapshot = await currentUserLibrarySnapshot();
        var modules = USER_BACKUP_MODULES.map(function (m) {
            return { key: m.key, type: m.type, label: m.label, count: snapshot.items.filter(function (it) { return it.type === m.type; }).length };
        });
        showUserTransferSheet('汇出字卡', '选择要放进用户字卡库备份档的模块', modules, false, function (selected) {
            var payload = { format: 'reverse-user-library-modules', version: 1, exportedAt: new Date().toISOString(), modules: [], selectedTypes: selected.slice(), library: { groups: [], items: [] } };
            selected.forEach(function (type) {
                var def = USER_BACKUP_MODULES.find(function (m) { return m.type === type; });
                if (!def) return;
                payload.modules.push(def.key);
                payload.library.items = payload.library.items.concat(snapshot.items.filter(function (it) { return it.type === type; }));
                payload.library.groups = payload.library.groups.concat(snapshot.groups.filter(function (g) { return g.type === type; }));
            });
            var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
            var url = URL.createObjectURL(blob), a = document.createElement('a');
            a.href = url; a.download = 'user-card-library-' + new Date().toISOString().slice(0, 10) + '.json';
            document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
            notify('用户字卡库已汇出', 'success', 2200);
        });
    }
    // 保留供其他备份入口使用；资料只包含用户四类模块，不混入梦角专属资料。
    window.getReverseUserLibraryExportData = function (selectedKeys) {
        var typeMap = { userReplies: 'card', userEmojis: 'emoji', userStickers: 'sticker', userPokes: 'poke', userStatuses: 'status' };
        var selectedTypes = (selectedKeys || []).map(function (key) { return typeMap[key]; }).filter(Boolean);
        var snapshot = normalizeLib(lib);
        return { format: 'reverse-user-library-modules', version: 1, exportedAt: new Date().toISOString(), modules: selectedTypes.map(function (t) { return USER_BACKUP_MODULES.find(function (m) { return m.type === t; }).key; }), selectedTypes: selectedTypes, library: { groups: snapshot.groups.filter(function (g) { return selectedTypes.indexOf(g.type) >= 0; }), items: snapshot.items.filter(function (it) { return selectedTypes.indexOf(it.type) >= 0; }) } };
    };
    function importUserLibrary(file) {
        return new Promise(function (resolve, reject) {
            var reader = new FileReader();
            reader.onerror = function () { reject(new Error('读取备份失败')); };
            reader.onload = function () {
                try {
                    var data = JSON.parse(reader.result);
                    if (data && data.format === 'dream-character-reply-library') throw new Error('这是梦角字卡库备份，请选择梦角字卡库作为汇入对象');
                    var source = data && data.library ? data.library : data;
                    if (Array.isArray(source)) source = { items: source, groups: [] };
                    var partial = !!(data && data.format === 'reverse-user-library-modules');
                    if (data && data.format && data.format !== 'reverse-user-library' && !partial) throw new Error('这不是用户字卡库备份');
                    if (!source || !(Array.isArray(source.items) || Array.isArray(source.cards) || Array.isArray(source.replies) || Array.isArray(source.mainCards)) || !Array.isArray(source.groups || [])) throw new Error('备份内容缺少用户字卡资料');
                    var incoming = normalizeLib(source);
                    var selectedTypes = partial && Array.isArray(data.selectedTypes)
                        ? data.selectedTypes.filter(function (t, i, a) { return ['card', 'emoji', 'sticker', 'poke', 'status'].indexOf(t) >= 0 && a.indexOf(t) === i; })
                        : (partial ? [] : USER_BACKUP_MODULES.map(function (m) { return m.type; }));
                    if (!selectedTypes.length) throw new Error('备份没有可汇入的用户字卡模块');
                    var moduleRows = USER_BACKUP_MODULES.filter(function (m) { return selectedTypes.indexOf(m.type) >= 0; }).map(function (m) {
                        return { type: m.type, label: m.label, count: incoming.items.filter(function (it) { return it.type === m.type; }).length };
                    });
                    showUserTransferSheet('导入字卡', '文件中包含 ' + moduleRows.length + ' 个模块', moduleRows, true, function (chosen, mode) {
                        try {
                            var chosenSet = new Set(chosen);
                            var addGroups = incoming.groups.filter(function (g) { return chosenSet.has(g.type); }).map(function (g) { return Object.assign({}, g); });
                            var addItems = incoming.items.filter(function (it) { return chosenSet.has(it.type); }).map(function (it) { return Object.assign({}, it); });
                            if (mode === 'overwrite') {
                                lib.items = lib.items.filter(function (it) { return !chosenSet.has(it.type); });
                                lib.groups = lib.groups.filter(function (g) { return !chosenSet.has(g.type); });
                            }
                            // 追加时按分组名称合并；冲突 ID 重新映射，避免字卡挂到错误分组。
                            var groupMap = new Map();
                            addGroups.forEach(function (g) {
                                var sourceId = g.id;
                                var same = lib.groups.find(function (old) { return old.type === g.type && old.name === g.name; });
                                if (same) { groupMap.set(sourceId, same.id); return; }
                                var idConflict = lib.groups.some(function (old) { return old.id === g.id; });
                                if (idConflict) g.id = uid();
                                groupMap.set(sourceId, g.id);
                                lib.groups.push(g);
                            });
                            addItems.forEach(function (it) { if (it.gid && groupMap.has(it.gid)) it.gid = groupMap.get(it.gid); });
                            if (mode === 'merge') {
                                var existing = new Set(lib.items.map(function (it) { return it.type + '\u0000' + it.text; }));
                                addItems = addItems.filter(function (it) { var k = it.type + '\u0000' + it.text; if (existing.has(k)) return false; existing.add(k); return true; });
                            }
                            lib.items = lib.items.concat(addItems);
                            saveLib(); rl.sel.clear(); rl.filter = 'all'; rl.search = ''; renderAll();
                            notify('用户字卡库已汇入（' + (mode === 'overwrite' ? '覆盖' : '追加') + '）；梦角字卡库未受影响', 'success', 3000);
                            resolve(true);
                        } catch (e) { reject(e); notify('汇入失败：' + (e.message || e), 'error', 3500); }
                    }, function () { resolve(false); });
                } catch (e) { reject(e); }
            };
            reader.readAsText(file, 'UTF-8');
        });
    }
    function createBackupMenu() {
        var wrap = document.createElement('div'); wrap.className = 'rc-backup-menu';
        var trigger = mkBtn('⇅', function () { pop.hidden = !pop.hidden; }, 'toolbar-icon-btn rc-backup-trigger');
        trigger.title = '汇入／汇出备份'; trigger.setAttribute('aria-label', '汇入／汇出备份');
        var pop = document.createElement('div'); pop.className = 'rc-backup-pop'; pop.hidden = true;
        var label = document.createElement('label'); label.textContent = '选择备份对象';
        var select = document.createElement('select');
        select.innerHTML = '<option value="partner">梦角字卡库</option><option value="user">用户字卡库</option>';
        label.appendChild(select);
        var actions = document.createElement('div'); actions.className = 'rc-backup-actions';
        var exp = mkBtn('↥ 汇出备份', async function () {
            try {
                if (select.value === 'partner') {
                    if (typeof window.exportDreamRoleBackup !== 'function') throw new Error('梦角备份功能尚未载入');
                    window.exportDreamRoleBackup();
                } else await exportUserLibrary();
                pop.hidden = true;
            } catch (e) { notify('汇出失败：' + (e.message || e), 'error', 3500); }
        });
        var imp = mkBtn('↧ 汇入备份', function () { file.value = ''; file.click(); });
        actions.appendChild(exp); actions.appendChild(imp);
        var file = document.createElement('input'); file.type = 'file'; file.accept = '.json,application/json'; file.hidden = true;
        file.addEventListener('change', async function () {
            var f = file.files && file.files[0]; if (!f) return;
            try {
                var raw = await f.text();
                var detected = null; try { detected = JSON.parse(raw); } catch (_) {}
                var format = detected && detected.format;
                if (format === 'dream-character-reply-library') {
                    if (typeof window.importDreamRoleBackup !== 'function') throw new Error('梦角备份功能尚未载入');
                    await window.importDreamRoleBackup(f);
                } else if (format === 'reverse-user-library' || format === 'reverse-user-library-modules') {
                    await importUserLibrary(f);
                } else if (select.value === 'partner') {
                    if (typeof window.importDreamRoleBackup !== 'function') throw new Error('梦角备份功能尚未载入');
                    await window.importDreamRoleBackup(f);
                } else await importUserLibrary(f);
                pop.hidden = true;
            } catch (e) { notify('汇入失败：' + (e.message || e), 'error', 3500); }
        });
        pop.appendChild(label); pop.appendChild(actions); pop.appendChild(file);
        wrap.appendChild(trigger); wrap.appendChild(pop);
        document.addEventListener('click', function (e) { if (!wrap.contains(e.target)) pop.hidden = true; });
        return wrap;
    }

    function setDreamLibraryView() {
        var modal = document.getElementById('custom-replies-modal');
        if (!modal) return;
        var panel = document.getElementById('rc-user-lib-panel');
        if (panel) panel.remove();
        ['cr-sub-tabs', 'custom-replies-list', 'cr-toolbar', 'add-custom-reply', 'batch-ops-toolbar'].forEach(function (id) {
            var el = document.getElementById(id); if (el) el.style.display = '';
        });
        var ann = document.getElementById('announcement-panel'); if (ann) ann.style.display = 'none';
        modal.querySelectorAll('.sidebar-btn').forEach(function (b) { if (b.dataset.major === 'announcement') b.style.display = ''; });
        var select = document.getElementById('rc-role-select-partner'); if (select) select.value = 'partner';
        var major = (typeof currentMajorTab !== 'undefined') ? currentMajorTab : 'reply';
        modal.querySelectorAll('.sidebar-btn').forEach(function (b) { b.classList.toggle('active', b.dataset.major === major); });
        if (major === 'announcement' && typeof window.switchToAnnouncementPanel === 'function') window.switchToAnnouncementPanel();
        else if (typeof renderReplyLibrary === 'function') renderReplyLibrary();
    }

    // 单一管理器外壳：角色差异只放在资料层，新增梦角时沿用此模板，不另造一套 UI。
    function openLib() {
        var modal = document.getElementById('custom-replies-modal');
        if (!modal) return;
        var main = modal.querySelector('.modal-main-view');
        if (!main) return;
        var oldPanel = document.getElementById('rc-user-lib-panel');
        if (!oldPanel) {
            oldPanel = document.createElement('div');
            oldPanel.id = 'rc-user-lib-panel';
            oldPanel.className = 'rc-user-lib-panel';
            oldPanel.innerHTML =
                '<div class="reply-tabs" id="rl-tabs"></div>' +
                '<div class="reply-toolbar" id="rl-tools"></div>' +
                '<div class="search-input-line" id="rl-search-wrap" style="display:none"><input class="in" id="rl-search" placeholder="搜寻内容…"></div>' +
                '<div class="group-filter-pills rl-pills" id="rl-pills"></div>' +
                '<div class="batch-action-bar rl-batch" id="rl-batch" style="display:none"></div>' +
                '<div class="content-list-area list-mode" id="rl-list"></div>';
            main.appendChild(oldPanel);
            userBackupMenu = createBackupMenu();
            oldPanel.querySelector('#rl-search').addEventListener('input', function (e) { rl.search = e.target.value; renderLib(); });
        }
        ['cr-sub-tabs', 'custom-replies-list', 'cr-toolbar', 'add-custom-reply', 'batch-ops-toolbar'].forEach(function (id) {
            var el = document.getElementById(id); if (el) el.style.display = 'none';
        });
        var ann = document.getElementById('announcement-panel'); if (ann) ann.style.display = 'none';
        modal.querySelectorAll('.sidebar-btn').forEach(function (b) { if (b.dataset.major === 'announcement') b.style.display = 'none'; });
        oldPanel.style.display = 'flex';
        var title = modal.querySelector('#cr-modal-title'); if (title) title.textContent = rl.major === 'atmosphere' ? '氛围感配置' : '回复库管理';
        var select = document.getElementById('rc-role-select-partner'); if (select) select.value = 'user';
        rl.major = rl.major || 'reply';
        renderLib();
        if (typeof showModal === 'function' && modal.style.display !== 'flex') showModal(modal);
    }

    window.openReverseUserLibrary = function () {
        if (!document.getElementById('rc-role-select-partner')) window.attachReverseRoleSelector();
        rl.major = 'reply'; rl.tab = 'card'; rl.filter = 'all'; rl.search = ''; rl.searchOn = false; rl.batch = false; rl.sel.clear();
        var modal = document.getElementById('custom-replies-modal');
        if (modal && typeof showModal === 'function') showModal(modal);
        openLib();
    };

    window.attachReverseRoleSelector = function () {
        var modal = document.getElementById('custom-replies-modal');
        if (!modal) return;
        var title = modal.querySelector('.modal-title');
        if (!title) return;
        var select = title.querySelector('#rc-role-select-partner');
        if (!select) {
            select = document.createElement('select');
            select.id = 'rc-role-select-partner';
            select.className = 'in';
            select.style.cssText = 'float:right;max-width:145px;padding:5px 8px;margin-left:10px;font-size:12px';
            select.innerHTML = '<option value="partner">' + esc(partner()) + '</option><option value="user">用户</option>';
            title.appendChild(select);
            select.addEventListener('change', function () {
                if (this.value === 'user') openLib();
                else setDreamLibraryView();
            });
        } else if (select.value === 'user') {
            // 每次由原生「自定义回复」入口重新打开时，预设回到成熟的梦角原版。
            setDreamLibraryView();
        }
        if (!modal._rcUserSidebarBound) {
            modal._rcUserSidebarBound = true;
            modal.querySelectorAll('.sidebar-btn').forEach(function (btn) {
                btn.addEventListener('click', function (e) {
                    var activeSelect = document.getElementById('rc-role-select-partner');
                    if (!activeSelect || activeSelect.value !== 'user') return;
                    e.preventDefault(); e.stopImmediatePropagation();
                    if (btn.dataset.major === 'announcement') return;
                    modal.querySelectorAll('.sidebar-btn').forEach(function (b) { b.classList.toggle('active', b === btn); });
                    rl.major = btn.dataset.major === 'atmosphere' ? 'atmosphere' : 'reply';
                    rl.tab = rl.major === 'reply' ? 'card' : 'poke';
                    rl.filter = 'all'; rl.search = ''; rl.searchOn = false; rl.batch = false; rl.sel.clear();
                    renderLib();
                }, true);
            });
        }
    };

    function renderLib() {
        var ov = document.getElementById('rc-user-lib-panel');
        if (!ov || ov.style.display === 'none') return;
        var $ = function (q) { return ov.querySelector(q); };
        var tab = rl.tab, isEmoji = tab === 'emoji', items = libItems(), groups = groupsOf(tab);
        var list = $('#rl-list');
        var searchInput = $('#rl-search'), searchWrap = $('#rl-search-wrap'); searchInput.value = rl.search; searchWrap.style.display = (rl.searchOn && tab !== 'sticker') ? 'flex' : 'none';
        var titleEl = document.getElementById('cr-modal-title');
        if (titleEl) titleEl.textContent = rl.major === 'atmosphere' ? '氛围感配置' : '回复库管理';

        // 主分类沿用「自定义回复」的两个原生侧栏；此处只呈现各自的子页签。
        var tabBar = $('#rl-tabs'); tabBar.innerHTML = '';
        var subTabs = rl.major === 'reply'
            ? [{ id: 'card', name: '主字卡' }, { id: 'emoji', name: 'Emoji' }, { id: 'sticker', name: '表情库' }]
            : [{ id: 'poke', name: '拍一拍' }, { id: 'status', name: '用户状态' }];
        subTabs.forEach(function (t) {
            var b = document.createElement('button'); b.type = 'button'; b.className = 'reply-tab-btn' + (rl.tab === t.id ? ' active' : ''); b.textContent = t.name;
            b.addEventListener('click', function () {
                rl.tab = t.id; rl.filter = 'all'; rl.batch = false; rl.sel.clear(); rl.search = ''; rl.searchOn = false;
                $('#rl-search').value = ''; $('#rl-search-wrap').style.display = 'none'; renderLib();
            });
            tabBar.appendChild(b);
        });

        var tools = $('#rl-tools'); tools.innerHTML = '';
        tools.style.display = 'flex';
        function svgIcon(path) { return '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round">' + path + '</svg>'; }
        function iconTool(title, icon, fn, active) {
            var b = mkBtn('', fn, 'toolbar-icon-btn' + (active ? ' active' : ''));
            b.innerHTML = icon; b.title = title; b.setAttribute('aria-label', title); tools.appendChild(b); return b;
        }
        iconTool('新增', svgIcon('<path d="M8 2.5v11M2.5 8h11"/>'), openAdd, false);
        iconTool('搜寻', svgIcon('<circle cx="6.8" cy="6.8" r="4.4"/><path d="m10.1 10.1 3.2 3.2"/>'), function () {
            rl.searchOn = !rl.searchOn; var si = $('#rl-search'), sw = $('#rl-search-wrap'); sw.style.display = rl.searchOn ? 'flex' : 'none';
            if (!rl.searchOn) { rl.search = ''; si.value = ''; } else si.focus(); renderLib();
        }, rl.searchOn);
        if (!isEmoji) iconTool('一键去重', svgIcon('<path d="M2 4h12M4 8h8M6 12h4"/>'), function () {
            var seen = new Set(), before = lib.items.length;
            lib.items = lib.items.filter(function (it) {
                if (it.type !== rl.tab) return true;
                var key = it.text;
                if (seen.has(key)) return false;
                seen.add(key); return true;
            });
            var removed = before - lib.items.length;
            saveLib(); rl.sel.clear(); renderAll(); notify(removed ? '已移除 ' + removed + ' 个重复项目' : '没有重复项目', 'success', 2200);
        }, false);
        if (!isEmoji) iconTool('批量管理', svgIcon('<rect x="1.8" y="1.8" width="5.1" height="5.1" rx="1"/><rect x="9.1" y="1.8" width="5.1" height="5.1" rx="1"/><rect x="1.8" y="9.1" width="5.1" height="5.1" rx="1"/><rect x="9.1" y="9.1" width="5.1" height="5.1" rx="1"/>'), function () { rl.batch = !rl.batch; rl.sel.clear(); renderLib(); }, rl.batch);
        if (!isEmoji && tab !== 'sticker') iconTool('分组管理', svgIcon('<path d="M1.8 4.2h4.3l1.3 1.4h6.8v6.5a1 1 0 0 1-1 1H2.8a1 1 0 0 1-1-1z"/>'), openGroupMgr, false);
        if (userBackupMenu) tools.appendChild(userBackupMenu);

        var pills = $('#rl-pills'); pills.innerHTML = '';
        function pill(key, label, count, color) {
            var b = document.createElement('button'); b.type = 'button'; b.className = 'rl-pill' + (rl.filter === key ? ' on' : '');
            b.innerHTML = (color ? '<i style="background:' + esc(color) + '"></i>' : '') + esc(label) + ' <small>' + count + '</small>';
            b.onclick = function () { rl.filter = key; rl.sel.clear(); renderLib(); };
            pills.appendChild(b);
        }
        pill('all', '全部', items.length);
        pill('ungrouped', '未分组', items.filter(function (i) { return !i.gid; }).length);
        groups.forEach(function (g) { pill(g.id, g.name + (g.disabled ? '（屏蔽）' : ''), items.filter(function (i) { return i.gid === g.id; }).length, g.color); });
        pill(RECYCLE_ID, '🗑 回收箱', items.filter(function (i) { return i.gid === RECYCLE_ID; }).length);

        var bar = $('#rl-batch');
        if (rl.batch) {
            bar.style.display = ''; bar.innerHTML = '';
            var vis = visibleItems();
            bar.appendChild(mkBtn('全选', function () { vis.forEach(function (i) { rl.sel.add(i.id); }); renderLib(); }));
            bar.appendChild(mkBtn('取消全选', function () { rl.sel.clear(); renderLib(); }));
            bar.appendChild(mkBtn('🚫 屏蔽／启用', function () {
                var sel = selectedItems(); if (!sel.length || !guard()) return;
                var blockAll = sel.some(function (i) { return !i.blocked; });
                sel.forEach(function (i) { i.blocked = blockAll; if (!blockAll && i.gid === RECYCLE_ID) releaseFromRecycle(i, i.pgid && groupById(i.pgid) ? i.pgid : ''); });
                saveLib(); renderAll();
            }));
            bar.appendChild(mkBtn('🏷 分组', function () { pickGroupFor(selectedItems()); }));
            bar.appendChild(mkBtn('🗑 删除', function () {
                var sel = selectedItems(); if (!sel.length) return;
                confirmSheet('删除所选项目？', '将删除 ' + sel.length + ' 个，删除后无法复原。', [{ label: '删除', cls: 'd', fn: function () { var ids = new Set(sel.map(function (i) { return i.id; })); lib.items = lib.items.filter(function (i) { return !ids.has(i.id); }); rl.sel.clear(); saveLib(); renderAll(); } }]);
            }));
            var cnt = document.createElement('span'); cnt.textContent = '已选 ' + rl.sel.size + ' / ' + vis.length; bar.appendChild(cnt);
        } else bar.style.display = 'none';

        list.innerHTML = '';
        var vis2 = visibleItems();
        if (!vis2.length) { list.innerHTML = '<div class="st" style="text-align:center;padding:18px 0">列表空空如也。点「＋ 新增」导入' + typeName(tab) + '。</div>'; return; }
        if (rl.filter === 'all' && !rl.search.trim()) {
            var blocks = groups.map(function (g) { return { key: g.id, name: g.name, color: g.color, flag: g.disabled ? ' · 已屏蔽' : '' }; });
            blocks.push({ key: '', name: '未分组', color: '#868E96', flag: '' });
            blocks.push({ key: RECYCLE_ID, name: '🗑 回收箱', color: '#868E96', flag: '' });
            blocks.forEach(function (b) { var its = vis2.filter(function (i) { return (i.gid || '') === b.key; }); if (its.length) list.appendChild(renderBlock(b, its)); });
        } else list.appendChild(renderBlock({ key: '__flat__', name: '', color: '', flag: '' }, vis2, true));
    }

    function renderBlock(b, its, flat) {
        var section = document.createElement('div');
        section.className = flat ? 'rl-group-block rl-user-flat-group' : 'rl-group-block';
        var body = document.createElement('div');
        if (!flat) {
            var group = groupsOf(rl.tab).find(function (g) { return g.id === b.key; });
            var collapsed = !!(group && group._collapsed);
            section.innerHTML =
                '<div class="rl-group-header' + (collapsed ? ' collapsed' : '') + '" style="' + (group && group.disabled ? 'opacity:.55;' : '') + '">' +
                    '<div class="rl-group-tag" title="' + (group && group.disabled ? '已屏蔽分组' : '分组') + '">' +
                        '<span style="width:8px;height:8px;border-radius:50%;background:' + esc(b.color || '#868E96') + ';flex-shrink:0"></span>' +
                        '<span style="font-size:12px;font-weight:700;color:' + esc(b.color || '#868E96') + '">' + esc(b.name) + '</span>' +
                        (group && group.disabled ? '<span style="font-size:10px">已屏蔽</span>' : '') +
                    '</div>' +
                    '<span style="font-size:11px;color:var(--text-secondary)">' + its.length + ' 条</span>' +
                    '<div style="flex:1"></div>' +
                    '<button class="grp-edit-btn" type="button" title="编辑分组" style="width:26px;height:26px;border-radius:8px;border:1px solid var(--border-color);background:var(--primary-bg);color:var(--text-secondary);cursor:pointer">✎</button>' +
                    '<span class="grp-chevron" style="color:var(--text-secondary)">⌄</span>' +
                '</div>';
            body.className = 'rl-group-body';
            body.style.display = collapsed ? 'none' : 'block';
            section.appendChild(body);
            section.querySelector('.rl-group-header').addEventListener('click', function (e) {
                if (e.target.closest('.grp-edit-btn')) return;
                if (group) group._collapsed = !group._collapsed;
                body.style.display = body.style.display === 'none' ? 'block' : 'none';
                section.querySelector('.rl-group-header').classList.toggle('collapsed', body.style.display === 'none');
            });
            section.querySelector('.grp-edit-btn').addEventListener('click', function (e) { e.stopPropagation(); openGroupEditor(group); });
        } else {
            body = section;
        }
        if (!its.length) {
            body.innerHTML = '<div style="padding:18px;text-align:center;font-size:12px;color:var(--text-secondary);opacity:.65">此分组暂无内容</div>';
        } else {
            // 字卡库管理页逐条完整呈现，不再将清单截断为前 80 条。
            its.forEach(function (it) { body.appendChild(itemRow(it)); });
        }
        return section;
    }

    function itemRow(it) {
        var row = document.createElement('div');
        row.className = 'custom-reply-item' + ((it.blocked || (it.gid === RECYCLE_ID)) ? ' disabled' : '');
        var g = it.gid && it.gid !== RECYCLE_ID ? groupById(it.gid) : null;
        var off = it.blocked || (g && g.disabled);
        if (off) row.classList.add('disabled');
        var groupBadge = g ? '<span style="display:inline-flex;align-items:center;gap:4px;padding:1px 7px;border-radius:10px;font-size:10px;background:' + esc(g.color || '#868E96') + '18;color:' + esc(g.color || '#868E96') + ';border:1px solid ' + esc(g.color || '#868E96') + '30;margin-top:5px"><i style="width:5px;height:5px;border-radius:50%;background:' + esc(g.color || '#868E96') + '"></i>' + esc(g.name) + '</span>' : '';
        var content = document.createElement('div');
        content.className = 'custom-reply-text';
        content.style.cssText = 'min-width:0;word-break:break-word;' + (off ? 'opacity:.65;' : '');
        if (it.type === 'sticker') {
            var img = document.createElement('img'); img.src = it.text; img.loading = 'lazy'; img.style.cssText = 'max-width:100%;max-height:90px;border-radius:8px;display:block;'; content.appendChild(img);
        } else {
            var textNode = document.createElement('div'); textNode.style.fontSize = '14px'; textNode.textContent = it.text; content.appendChild(textNode);
        }
        if (groupBadge) { var badge = document.createElement('div'); badge.innerHTML = groupBadge; content.appendChild(badge.firstChild); }
        if (it.type === 'sticker' && it.gid === RECYCLE_ID) {
            var approvalBadge = document.createElement('div');
            approvalBadge.textContent = '🔒 尚未获梦角审批 · 反向模式不可使用';
            approvalBadge.style.cssText = 'margin-top:6px;font-size:11px;color:var(--text-secondary);opacity:.8';
            content.appendChild(approvalBadge);
        }
        row.appendChild(content);
        if (rl.batch) {
            var selected = rl.sel.has(it.id);
            row.classList.toggle('rl-selected', selected);
            row.style.cursor = 'pointer';
            var check = document.createElement('div'); check.className = 'rl-batch-check';
            check.style.cssText = 'border:1.5px solid ' + (selected ? 'var(--accent-color)' : 'var(--border-color)') + ';background:' + (selected ? 'var(--accent-color)' : 'transparent') + ';';
            check.textContent = selected ? '✓' : '';
            row.insertBefore(check, content);
            row.addEventListener('click', function () { if (rl.sel.has(it.id)) rl.sel.delete(it.id); else rl.sel.add(it.id); renderLib(); });
            return row;
        }
        var actions = document.createElement('div'); actions.className = 'custom-reply-actions';
        var bBlock = mkBtn(it.blocked ? '◉' : '⊘', function () {
            if (!guard()) return;
            if (it.blocked && it.gid === RECYCLE_ID) releaseFromRecycle(it, it.pgid && groupById(it.pgid) ? it.pgid : '');
            else it.blocked = !it.blocked;
            saveLib(); renderAll();
        }, 'reply-action-mini toggle-default' + (it.blocked ? ' active' : '')); bBlock.title = it.blocked ? '启用' : '屏蔽';
        var bTag = mkBtn('⌑', function () { pickGroupFor([it]); }, 'reply-action-mini'); bTag.title = '分组';
        actions.appendChild(bBlock); actions.appendChild(bTag);
        if (it.type !== 'sticker') {
            var bEdit = mkBtn('✎', function () {
                var input = document.createElement('input'); input.type = 'text'; input.value = it.text;
                input.style.cssText = 'width:100%;box-sizing:border-box;padding:6px 8px;border:1.5px solid var(--accent-color);border-radius:8px;background:var(--secondary-bg);color:var(--text-primary);font:inherit;';
                content.innerHTML = ''; content.appendChild(input); input.focus();
                var committed = false;
                var commit = function () { if (committed) return; committed = true; var v = input.value.trim(); if (v && v !== it.text && !lib.items.some(function (x) { return x.type === it.type && x.text === v; })) { it.text = v; saveLib(); } renderAll(); };
                input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); commit(); } if (e.key === 'Escape') { committed = true; renderLib(); } });
                input.addEventListener('blur', commit);
            }, 'reply-action-mini edit-btn'); bEdit.title = '编辑'; actions.appendChild(bEdit);
        }
        var bDel = mkBtn('×', function () {
            confirmSheet('删除这个' + typeName(it.type) + '？', it.type === 'sticker' ? '删除后无法复原。' : '「' + it.text.slice(0, 40) + '」删除后无法复原。', [{ label: '删除', cls: 'd', fn: function () { lib.items = lib.items.filter(function (x) { return x.id !== it.id; }); rl.sel.delete(it.id); saveLib(); renderAll(); } }]);
        }, 'reply-action-mini delete-btn'); bDel.title = '删除';
        actions.appendChild(bDel); row.appendChild(actions);
        return row;
    }

    function pickGroupFor(list) {
        if (!list.length) return;
        if (!guard()) return;
        var type = list[0].type, ov = mkOverlay();
        ov.innerHTML = '<div class="rc-sheet"><h3>放进哪个分组？</h3><div class="rl-acts" style="display:flex;flex-direction:column;gap:8px;margin-top:12px"></div></div>';
        var box = ov.querySelector('.rl-acts');
        [{ id: '', name: '未分组' }].concat(groupsOf(type)).forEach(function (g) {
            box.appendChild(mkBtn(g.name, function () {
                list.forEach(function (it) { releaseFromRecycle(it, g.id); });
                ov.remove(); saveLib(); renderAll();
            }, 'btn'));
        });
        box.appendChild(mkBtn('取消', function () { ov.remove(); }, 'btn'));
        ov.addEventListener('click', function (e) { if (e.target === ov) ov.remove(); });
    }

    function fileToDataUrl(file, max) {
        return new Promise(function (resolve, reject) {
            var fr = new FileReader();
            fr.onload = function () {
                var img = new Image();
                img.onload = function () {
                    var sc = Math.min(1, max / Math.max(img.width, img.height)), w = Math.max(1, Math.round(img.width * sc)), h = Math.max(1, Math.round(img.height * sc));
                    var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
                    cv.getContext('2d').drawImage(img, 0, 0, w, h);
                    try { resolve(cv.toDataURL('image/webp', 0.85)); } catch (e) { resolve(fr.result); }
                };
                img.onerror = function () { resolve(fr.result); };
                img.src = fr.result;
            };
            fr.onerror = reject;
            fr.readAsDataURL(file);
        });
    }
    function openAdd() {
        var type = rl.tab, ov = mkOverlay(), isStk = type === 'sticker', isEmoji = type === 'emoji';
        var defGid = (rl.filter !== 'all' && rl.filter !== 'ungrouped' && rl.filter !== RECYCLE_ID) ? rl.filter : '';
        ov.innerHTML = '<div class="rc-sheet"><h3>新增' + typeName(type) + '</h3>' +
            '<label class="f">放进分组</label><select class="in" id="ra-g"></select>' +
            (isStk ? '<label class="f">选择图片（可多选）</label><input class="in" id="ra-file" type="file" accept="image/*" multiple>'
                   : '<label class="f">' + (isEmoji ? '输入 Emoji（可一次输入多个，每行一个）' : '内容（一行一个，可一次贴上多个；也可写「分组｜内容」自动分组）') + '</label><textarea class="in" id="ra-text" style="height:140px;resize:vertical"></textarea>') +
            (approvalOn() ? '<p class="lead">新增的内容要先经过' + esc(partner()) + '审批（本日通过率 ' + getRate() + '%），没通过的会进回收箱。</p>' : '') +
            '<div class="st" id="ra-st"></div>' +
            '<div class="row"><button class="btn" id="ra-x" type="button">取消</button><button class="btn p" id="ra-ok" type="button">加入</button></div></div>';
        var sel = ov.querySelector('#ra-g');
        sel.innerHTML = '<option value="">未分组</option>' + groupsOf(type).map(function (g) { return '<option value="' + esc(g.id) + '">' + esc(g.name) + '</option>'; }).join('');
        sel.value = defGid;
        ov.addEventListener('click', function (e) { if (e.target === ov) ov.remove(); });
        ov.querySelector('#ra-x').onclick = function () { ov.remove(); };
        ov.querySelector('#ra-ok').onclick = async function () {
            var st = ov.querySelector('#ra-st'), entries = [];
            if (isStk) {
                var files = Array.from(ov.querySelector('#ra-file').files || []);
                if (!files.length) { st.textContent = '先选择图片。'; return; }
                st.textContent = '处理图片中…';
                for (var i = 0; i < files.length; i++) { try { entries.push(await fileToDataUrl(files[i], 256)); } catch (e) {} }
            } else {
                entries = ov.querySelector('#ra-text').value.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
                if (!entries.length) { st.textContent = '先输入内容。'; return; }
            }
            var r = addItems(type, entries, sel.value);
            ov.remove(); renderAll();
            if (!approvalOn()) notify('已加入 ' + r.added + ' 个' + (r.skipped ? '，略过重复 ' + r.skipped + ' 个' : ''), 'success', 2600);
        };
    }

    // 分组管理：只留一颗键，展开成折叠式悬浮视窗（新增／屏蔽／编辑／删除）
    function openGroupMgr() {
        if (document.getElementById('rc-gm-ov')) return;
        var ov = mkOverlay();
        ov.id = 'rc-gm-ov';
        ov.innerHTML = '<div class="rc-sheet"><div class="rl-top"><h3 id="gm-title"></h3><button class="rl-x" id="gm-x" type="button">✕</button></div>' +
            '<div class="row" style="margin-top:8px"><button class="btn p" id="gm-add" type="button">＋ 新增分组</button></div>' +
            '<div id="gm-list" style="margin-top:12px"></div>' +
            '<div class="st">删除分组不会删掉里面的内容（可选择一并删除）。屏蔽分组＝整组暂时不能用。回收箱是固定分组，不能删除。</div></div>';
        ov.addEventListener('click', function (e) { if (e.target === ov) ov.remove(); });
        ov.querySelector('#gm-x').onclick = function () { ov.remove(); };
        ov.querySelector('#gm-add').onclick = function () { openGroupEditor(null); };
        renderGm();
    }
    function renderGm() {
        var ov = document.getElementById('rc-gm-ov');
        if (!ov) return;
        ov.querySelector('#gm-title').textContent = '📁 分组管理 · ' + typeName(rl.tab);
        var list = ov.querySelector('#gm-list'); list.innerHTML = '';
        var groups = groupsOf(rl.tab);
        if (!groups.length) list.innerHTML = '<div class="st" style="text-align:center">还没有分组。</div>';
        groups.forEach(function (g) {
            var cnt = lib.items.filter(function (i) { return i.type === rl.tab && i.gid === g.id; }).length;
            var d = document.createElement('details'); d.className = 'rl-folder';
            d.innerHTML = '<summary><span><i style="display:inline-block;width:8px;height:8px;border-radius:50%;background:' + esc(g.color) + ';margin-right:6px"></i>' + esc(g.name) + (g.disabled ? '（已屏蔽）' : '') + '</span><small>' + cnt + ' 个</small></summary>';
            var row = document.createElement('div'); row.className = 'rl-grow';
            var lk = locked() ? ' lk' : '';
            row.appendChild(mkBtn(g.disabled ? '👁 启用' : '🚫 屏蔽', function () { if (!guard()) return; g.disabled = !g.disabled; saveLib(); renderAll(); renderGm(); }, lk.trim()));
            row.appendChild(mkBtn('✎ 编辑', function () { openGroupEditor(g); }));
            row.appendChild(mkBtn('🗑 删除', function () {
                confirmSheet('删除分组「' + g.name + '」？', '组内有 ' + cnt + ' 个项目。', [
                    { label: '只删分组（项目移到未分组）', fn: function () { lib.items.forEach(function (i) { if (i.gid === g.id) i.gid = ''; if (i.pgid === g.id) i.pgid = ''; }); lib.groups = lib.groups.filter(function (x) { return x.id !== g.id; }); if (rl.filter === g.id) rl.filter = 'all'; saveLib(); renderAll(); renderGm(); notify('已删除分组「' + g.name + '」', 'success', 2200); } },
                    { label: '连项目一起删除', cls: 'd', fn: function () { lib.items = lib.items.filter(function (i) { return i.gid !== g.id; }); lib.groups = lib.groups.filter(function (x) { return x.id !== g.id; }); if (rl.filter === g.id) rl.filter = 'all'; saveLib(); renderAll(); renderGm(); notify('已删除分组「' + g.name + '」及其项目', 'success', 2200); } }
                ]);
            }, 'd'));
            d.appendChild(row);
            list.appendChild(d);
        });
        var rc = lib.items.filter(function (i) { return i.type === rl.tab && i.gid === RECYCLE_ID; }).length;
        var r = document.createElement('div'); r.className = 'st'; r.textContent = '🗑 回收箱（固定）· ' + rc + ' 个'; list.appendChild(r);
    }
    function openGroupEditor(g) {
        var ov = mkOverlay(), color = g ? g.color : PALETTE[Math.floor(Math.random() * 7)];
        ov.innerHTML = '<div class="rc-sheet"><h3>' + (g ? '编辑分组' : '新增分组') + '</h3>' +
            '<label class="f">名称</label><input class="in" id="ge-n" placeholder="例如：撒娇、日常、吵架">' +
            '<label class="f">颜色</label><div class="rl-sw" id="ge-c"></div>' +
            '<div class="st" id="ge-st"></div><div class="row"><button class="btn" id="ge-x" type="button">取消</button><button class="btn p" id="ge-ok" type="button">储存</button></div></div>';
        var inp = ov.querySelector('#ge-n'); inp.value = g ? g.name : '';
        var sw = ov.querySelector('#ge-c');
        function paint() { sw.innerHTML = ''; PALETTE.forEach(function (c) { var i = document.createElement('i'); i.style.background = c; if (c === color) i.className = 'on'; i.onclick = function () { color = c; paint(); }; sw.appendChild(i); }); }
        paint();
        ov.addEventListener('click', function (e) { if (e.target === ov) ov.remove(); });
        ov.querySelector('#ge-x').onclick = function () { ov.remove(); };
        ov.querySelector('#ge-ok').onclick = function () {
            var name = inp.value.trim(), st = ov.querySelector('#ge-st');
            if (!name || name === RECYCLE_NAME || name === '未分组') { st.textContent = '这个分组名称不能用。'; return; }
            if (groupsOf(rl.tab).some(function (x) { return x.name === name && (!g || x.id !== g.id); })) { st.textContent = '已经有同名分组。'; return; }
            if (g) { g.name = name; g.color = color; } else lib.groups.push({ id: uid(), name: name, color: color, type: rl.tab, disabled: false });
            saveLib(); ov.remove(); renderAll(); renderGm();
        };
    }

    // ───────────── 发送：反向模式只能发字卡 ─────────────
    var origSend = window.sendMessage;
    var nextSource = null;
    var replyAuthorized = false;
    function pickSource() { return 'cards'; }

    window.sendMessage = function (textOverride, type) {
        type = type || 'normal';
        if (enabled() && replyAuthorized) { notify('梦角正在准备回复，请等他开始回复后再发送下一轮。', 'info', 2400); return; }
        if (!enabled()) return origSend.apply(this, arguments);
        if (textOverride != null && type === 'normal') {
            var injectedText = String(textOverride || '').trim();
            if (!injectedText) return;
            if (!systemFreeInputEnabled()) {
                if (typeof addMessage === 'function') {
                    addMessage({ id: Date.now() + Math.random(), sender: 'user', text: injectedText, timestamp: new Date(), status: 'ghost', favorited: false, note: null, replyTo: null, type: 'normal', ghostMessage: true });
                    if (typeof playSound === 'function') playSound('send');
                    if (typeof throttledSaveData === 'function') throttledSaveData();
                }
                return;
            }
            // 系统允许自由输入时，手动文字成为正式消息并进入同一套系统干预流程。
            sendCardWithInterference({ id: 'free-' + Date.now(), type: 'card', text: injectedText, group: '自由输入' }, this);
            return;
        }
        if (type !== 'normal') return origSend.apply(this, arguments);
        var ta = inputEl();
        var hasImage = !!(typeof DOMElements !== 'undefined' && DOMElements.imageInput && DOMElements.imageInput.files && DOMElements.imageInput.files[0]);

        if (ui.selected) {
            var card = ui.selected;
var requiredType = card.type === 'status' ? 'status' : ensureRequiredReplyType();
            if (!requiredType) { notify('目前没有符合系统机率设置的已审批内容，暂时无法发送。', 'warning', 2800); return; }
            if (requiredType && card.type !== requiredType) {
                notify('本则系统要求使用「' + ({ card: '主字卡', emoji: 'Emoji', sticker: '表情包', poke: '拍一拍' }[requiredType]) + '」。', 'warning', 2600);
                return;
            }
            ui.selected = null; ui.draw = false;
            if (ta) ta.value = '';
            setOpen(false);
            if (card.type === 'status') { setMyStatus(card); return; }
            sendCardWithInterference(card, this);
            return;
        }
        if (hasImage) { if (ta) ta.value = ''; notify('反向模式本轮须使用系统指定的四种回复形式，暂不接受独立图片发送。', 'info', 2800); return; }
        var q = currentQuery();
        // 系统关闭自由输入时，手动文字按发送自动成为幽灵消息；开启时则作为正式消息送入干预流程。
        if (stripQuery(q)) {
            var freeText = String(q).trim();
            if (ta) { ta.value = ''; ta.style.height = '46px'; }
            if (!systemFreeInputEnabled()) {
                if (typeof addMessage === 'function') {
                    addMessage({ id: Date.now() + Math.random(), sender: 'user', text: freeText, timestamp: new Date(), status: 'ghost', favorited: false, note: null, replyTo: null, type: 'normal', ghostMessage: true });
                    if (typeof playSound === 'function') playSound('send');
                    if (typeof throttledSaveData === 'function') throttledSaveData();
                }
            } else {
                sendCardWithInterference({ id: 'free-' + Date.now(), type: 'card', text: freeText, group: '自由输入' }, this);
            }
            setOpen(false);
            return;
        }
        if (ui.type === 'sticker') { notify('先点选一张表情包，再按发送', 'info', 2200); setOpen(true); return; }
        if (!stripQuery(q)) { notify('先从清单里选一个，再按发送', 'info', 2200); setOpen(true); return; }
        var res = findCards(q, scopeCards()).list;
        if (!res.length) { notify('字卡库里没有这个词，换个词试试', 'info', 2400); setOpen(true); return; }
        ui.selected = res[0].card;
        setOpen(true);
        notify('已选最推荐的一张，确认后再按一次发送', 'info', 2200);
    };
    // ───────────── 横刀夺爱：每一则用户消息独立抽样 ─────────────
    var INTERFERENCE_KEY = 'rc_system_interference_level_v1';
    var SYSTEM_FREE_INPUT_KEY = 'rc_system_free_input_enabled_v1';
    var INTERFERENCE_RATE = { low: 0.10, medium: 0.25, high: 0.45 };
    // 自由输入是系统干预设置，不再由梦角掌控。预设关闭以保留旧版「手动文字为幽灵讯息」的行为。
    function systemFreeInputEnabled() {
        try { return localStorage.getItem(sessionKey(SYSTEM_FREE_INPUT_KEY)) === 'true'; } catch (e) { return false; }
    }
    function setSystemFreeInputEnabled(value) {
        try { localStorage.setItem(sessionKey(SYSTEM_FREE_INPUT_KEY), value ? 'true' : 'false'); return true; }
        catch (e) { return false; }
    }
    var CROSS_WEIGHTS = { card: 35, emoji: 20, sticker: 20, poke: 15 };
    function activeCandidates(type, original) {
        var originalBaseText = original && (original._rcBaseText != null ? original._rcBaseText : original.text);
        return lib.items.filter(function (it) {
            return it && it.type === type && !it.blocked && it.gid !== RECYCLE_ID &&
                !(it.type === original.type && it.text === originalBaseText);
        });
    }
    // 主字卡每次送出时，独立抽取 10%～33% 的拼接机率；不改动字卡库原文。
    function addOptionalEmojiToMainCard(card) {
        if (!card || card.type !== 'card') return card;
        var emojiPool = lib.items.filter(function (it) { return it && it.type === 'emoji' && isUsable(it) && String(it.text || '').trim(); });
        if (!emojiPool.length) return card;
        var chance = 0.10 + Math.random() * 0.23;
        if (Math.random() >= chance) return card;
        var emoji = emojiPool[Math.floor(Math.random() * emojiPool.length)];
        var baseText = String(card.text || '');
        return Object.assign({}, card, { _rcBaseText: baseText, text: baseText + (baseText ? ' ' : '') + String(emoji.text).trim(), rcEmojiCombined: true });
    }
    function weightedCrossType(original) {
        var available = Object.keys(CROSS_WEIGHTS).filter(function (type) {
            return type !== original.type && activeCandidates(type, original).length > 0;
        });
        if (!available.length) return null;
        var total = available.reduce(function (n, type) { return n + CROSS_WEIGHTS[type]; }, 0);
        var roll = Math.random() * total;
        for (var i = 0; i < available.length; i++) {
            roll -= CROSS_WEIGHTS[available[i]];
            if (roll < 0) {
                var candidates = activeCandidates(available[i], original);
                return candidates[Math.floor(Math.random() * candidates.length)] || null;
            }
        }
        return null;
    }
    function chooseReplacement(original) {
        var same = activeCandidates(original.type, original);
        var useSame = Math.random() < 0.70;
        if (useSame && same.length) return same[Math.floor(Math.random() * same.length)];
        // 同类型无候选时直接转跨类型；不重抽 70／30。若跨类型也无候选，退回可用同类型，避免无故截留。
        var cross = weightedCrossType(original);
        if (cross) return cross;
        return same.length ? same[Math.floor(Math.random() * same.length)] : null;
    }
    function interferenceLevel() {
        // 默认中档，确保干预机制首次启用时也实际运行；用户可在设置页切换档位。
        try { return localStorage.getItem(sessionKey(INTERFERENCE_KEY)) || 'medium'; } catch (e) { return 'medium'; }
    }
    function messageVisual(item) {
        if (!item) return { text: '', image: null, type: '' };
        return item.type === 'sticker' ? { text: '', image: item.text, type: 'sticker' } : { text: String(item.text || ''), image: null, type: item.type || 'card' };
    }
    function addInterferenceMeta(original, delivered, intercepted) {
        try {
            var msg = (typeof messages !== 'undefined' && messages.length) ? messages[messages.length - 1] : null;
            if (!msg || msg.sender !== 'user' && msg.sender !== 'system') return;
            var ov = messageVisual(original), dv = intercepted ? { text: '（消息被截留）', image: null } : messageVisual(delivered);
            msg.systemInterference = {
                originalText: ov.text, originalImage: ov.image, originalType: ov.type,
                deliveredText: dv.text, deliveredImage: dv.image, deliveredType: dv.type,
                intercepted: !!intercepted
            };
            if (typeof renderMessages === 'function') renderMessages(true);
            if (typeof throttledSaveData === 'function') throttledSaveData();
        } catch (e) { console.warn('interference metadata failed', e); }
    }
    function sendCardPayload(item, context, original, intercepted, wasInterfered) {
        if (intercepted) {
            addMessage({ id: Date.now() + Math.random(), sender: 'user', text: '（消息被截留）', timestamp: new Date(), status: 'sent', favorited: false, note: null, replyTo: null, type: 'normal' });
            if (wasInterfered) addInterferenceMeta(original, null, true);
            return;
        }
        if (!item) {
            addMessage({ id: Date.now() + Math.random(), sender: 'user', text: '（消息被截留）', timestamp: new Date(), status: 'sent', favorited: false, note: null, replyTo: null, type: 'normal' });
            if (wasInterfered) addInterferenceMeta(original, null, true);
            return;
        }
        if (item.type === 'sticker') sendSticker(item);
        else if (item.type === 'poke') sendPoke(item);
        else {
            sentMap.set(item.text, item.group || '');
            if (sentMap.size > 80) sentMap.delete(sentMap.keys().next().value);
            origSend.call(context, item.text, 'normal');
            registerFormalDelivery(item.type || 'card');
        }
        if (wasInterfered) addInterferenceMeta(original, item, false);
    }
    function sendCardWithInterference(card, context) {
        card = addOptionalEmojiToMainCard(card);
        var level = interferenceLevel();
        var rate = INTERFERENCE_RATE[level] || INTERFERENCE_RATE.medium;
        // 每一条消息重新独立抽取干预率、截留／替换结果及替换类型。
        if (!rate || Math.random() >= rate) { sendCardPayload(card, context, card, false, false); return; }
        if (Math.random() < 0.10) { sendCardPayload(null, context, card, true, true); return; }
        var replacement = chooseReplacement(card);
        sendCardPayload(replacement, context, card, !replacement, true);
    }

    // 聊天室表情包选择器也走同一套逐消息干预流程，避免绕过系统判定。
    window._rcHandleExternalSticker = function (src, sendOriginal) {
        if (enabled() && replyAuthorized) { notify('梦角正在准备回复，请稍候。', 'info', 2200); return; }
        if (enabled() && ensureRequiredReplyType() !== 'sticker') {
            notify('本则系统要求使用「' + ({ card: '主字卡', emoji: 'Emoji', sticker: '表情包', poke: '拍一拍' }[ensureRequiredReplyType()] || '指定形式') + '」。', 'info', 2600);
            return;
        }
        var original = { type: 'sticker', text: src };
        var rate = INTERFERENCE_RATE[interferenceLevel()] || INTERFERENCE_RATE.medium;
        if (!enabled()) { if (typeof sendOriginal === 'function') sendOriginal(); return; }
        if (!rate || Math.random() >= rate) {
            if (typeof sendOriginal === 'function') sendOriginal();
            registerFormalDelivery('sticker');
            return;
        }
        if (Math.random() < 0.10) { sendCardPayload(null, window, original, true, true); return; }
        var replacement = chooseReplacement(original);
        sendCardPayload(replacement, window, original, !replacement, true);
    };

    // 回复统一由系统回合计数器触发，不再逐条安排回复。
    function queueReply() { /* 兼容旧调用；是否回复由 registerFormalDelivery 统一判断。 */ }
    function sendSticker(it) {
        addMessage({ id: Date.now(), sender: 'user', text: '', timestamp: new Date(), image: it.text, status: 'sent', favorited: false, note: null, replyTo: null, type: 'normal', rcDeliveredType: 'sticker' });
        if (typeof playSound === 'function') playSound('send');
        registerFormalDelivery('sticker');
    }
    function sendPoke(it) {
        var me = (typeof settings !== 'undefined' && settings.myName) || '我';
        var act = (typeof window._sanitizePokeTextForDisplay === 'function') ? window._sanitizePokeTextForDisplay(it.text) : it.text;
        addMessage({ id: Date.now() + Math.random(), text: me + ' ' + act, timestamp: new Date(), type: 'poke-event', sender: 'user', status: 'sent', rcDeliveredType: 'poke' });
        if (typeof playSound === 'function') playSound('my_poke');
        registerFormalDelivery('poke');
    }
    function setMyStatus(it) {
        if (typeof settings === 'undefined') return;
        settings.myStatus = it.text;
        try { if (typeof DOMElements !== 'undefined' && DOMElements.me && DOMElements.me.statusText) DOMElements.me.statusText.textContent = it.text; } catch (e) {}
        if (typeof throttledSaveData === 'function') throttledSaveData();
        notify('状态已更新', 'success', 2000);
    }
    var origSimulate = window.simulateReply;
    var GEMINI_KEY = 'rc_gemini_api_key_v1';
    function getGeminiKey() { try { return localStorage.getItem(GEMINI_KEY) || ''; } catch (e) { return ''; } }
    function shouldUseGemini() {
        if (cfg.source === 'gemini') return !!getGeminiKey();
        if (cfg.source === 'mixed' && getGeminiKey()) return Math.random() < 0.5;
        return false;
    }
    async function runGeminiReply() {
        var key = getGeminiKey();
        if (!key) return false;
        replyAuthorized = true;
        showTyping();
        try {
            var history = buildContents().slice(-24).map(function(m){
                var body = m.parts && m.parts[0] ? String(m.parts[0].text || '') : '';
                return (m.role === 'model' ? '梦角：' : '用户：') + body;
            }).filter(Boolean).join('\n');
            var prompt = systemText(null) + controlText() + '\n请以梦角身份自然回复，保持角色连续性。请严格输出一个 JSON 对象，不要使用 Markdown 代码围栏，格式为：{\"reply\":\"聊天正文\",\"nicknameReview\":[{\"id\":\"候选编号\",\"approved\":true}],\"userNicknameReview\":[{\"id\":\"候选编号\",\"approved\":true}]}。两组候选都由用户添加；nicknameReview 只审批梦角昵称候选，userNicknameReview 只审批用户昵称候选。你不得自行创造用户候选、直接修改任何当前昵称或指定更换时间。\n\n最近聊天记录：\n' + history;
            var response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
                method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
                body: JSON.stringify({ model: 'gemini-3.8-flash', input: prompt, store: false })
            });
            if (!response.ok) throw new Error('Gemini API ' + response.status);
            var data = await response.json();
            var rawText = data && Array.isArray(data.steps) ? data.steps.filter(function(step){ return step.type === 'model_output'; }).map(function(step){ return (step.content || []).filter(function(part){ return part.type === 'text'; }).map(function(part){ return part.text || ''; }).join(''); }).join('\n').trim() : '';
            if (!rawText) throw new Error('AI 未返回可用文字');
            var parsed = null;
            try {
                var clean = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
                parsed = JSON.parse(clean);
            } catch (parseError) { parsed = null; }
            var replyText = parsed && typeof parsed.reply === 'string' ? parsed.reply.trim() : rawText;
            if (parsed && typeof parsed === 'object') {
                applyNicknameReview(parsed.nicknameReview);
                applyUserNicknameReview(parsed.userNicknameReview);
                var nicknameChanges = applyNicknameDirective();
                if (nicknameChanges && (nicknameChanges.partner || nicknameChanges.user)) {
                    var changedNames = [];
                    if (nicknameChanges.partner) changedNames.push('梦角改用「' + nicknameChanges.partner + '」');
                    if (nicknameChanges.user) changedNames.push('你的昵称改为「' + nicknameChanges.user + '」');
                    notify(changedNames.join('；'), 'info', 3200);
                }
            }
            if (!replyText) throw new Error('AI 未返回可用聊天正文');
            await deliver(replyText);
            window._rcDreamDone();
            hideTyping();
            replyAuthorized = false;
            return true;
        } catch (error) {
            hideTyping();
            replyAuthorized = false;
            console.warn('[ReverseCards] Gemini 回复失败，改用本地字卡：', error);
            notify('AI 回复暂时不可用，已改用本地字卡回复。', 'warning', 3000);
            return false;
        }
    }
    window.simulateReply = function () {
        if (enabled()) {
            if (!replyAuthorized) return;
            replyAuthorized = false;
            nextSource = null;
            if (shouldUseGemini()) { runGeminiReply().then(function(ok){ if (!ok && typeof origSimulate === 'function') origSimulate.call(window); }); return; }
        }
        if (typeof origSimulate === 'function') return origSimulate.apply(this, arguments);
    };

    // ───────────── 本地字卡回复 ─────────────

    function showTyping() {
        if (window._rcUserTurn()) return;
        try {
            if (typeof settings === 'undefined' || !settings.typingIndicatorEnabled) return;
            var w = document.getElementById('typing-indicator-wrapper'), l = document.getElementById('typing-indicator-label'), a = document.getElementById('typing-indicator-avatar');
            if (l) l.textContent = settings.typingText || (settings.partnerName || '对方') + ' 正在看你的字卡';
            if (a && typeof DOMElements !== 'undefined' && DOMElements.partner && DOMElements.partner.avatar) {
                var img = DOMElements.partner.avatar.querySelector('img');
                a.innerHTML = img ? '<img src="' + img.src + '">' : '<i class="fas fa-user"></i>';
            }
            if (w) { if (typeof positionTypingIndicator === 'function') positionTypingIndicator(); w.style.display = 'block'; }
            if (typeof DOMElements !== 'undefined' && DOMElements.chatContainer) DOMElements.chatContainer.scrollTop = DOMElements.chatContainer.scrollHeight;
        } catch (e) {}
    }
    function hideTyping() {
        try {
            if (window._typingIndicatorAutoHideTimer) { clearTimeout(window._typingIndicatorAutoHideTimer); window._typingIndicatorAutoHideTimer = null; }
            var w = document.getElementById('typing-indicator-wrapper'); if (!w) return;
            var inner = w.querySelector('.typing-indicator');
            if (inner) { inner.classList.add('hiding'); setTimeout(function () { w.style.display = 'none'; inner.classList.remove('hiding'); }, 240); }
            else w.style.display = 'none';
        } catch (e) {}
    }
    function markRead() {
        setTimeout(function () {
            try {
                var changed = false;
                messages.forEach(function (m) { if (m.sender === 'user' && m.status !== 'read') { m.status = 'read'; changed = true; } });
                if (changed) { if (typeof _updateReadReceiptsDOM === 'function') _updateReadReceiptsDOM(); if (typeof throttledSaveData === 'function') throttledSaveData(); }
            } catch (e) {}
        }, 1200);
    }
    function buildContents() {
        var list = (typeof messages !== 'undefined' ? messages : []).filter(function (m) {
            return m && !m.ghostMessage && m.status !== 'ghost' && !m.deleted && ((m.text && String(m.text).trim()) || (m.image && m.sender === 'user')) && (m.type === 'normal' || m.type === undefined) && m.sender && m.sender !== 'system';
        }).slice(-30);
        var out = [];
        list.forEach(function (m) {
            var role = m.sender === 'user' ? 'user' : 'model', text = (m.text && String(m.text).trim()) || '（她发了一张表情包）';
            if (role === 'user' && m.text) { var g = sentMap.get(m.text); text = (g ? '【她打出的字卡・' + g + '】' : '【她打出的字卡】') + text; }
            var last = out[out.length - 1];
            if (last && last.role === role) last.parts[0].text += '\n' + text; else out.push({ role: role, parts: [{ text: text }] });
        });
        while (out.length && out[0].role !== 'user') out.shift();
        if (!out.length) return null;
        if (out[out.length - 1].role === 'model') out.push({ role: 'user', parts: [{ text: '（她没有再出牌，你可以接着说下去）' }] });
        return out;
    }

    // 梦角每次只看到字卡库的一部分（库本身没有上限）
    function buildCatalog() {
        function sample(arr, n) {
            var a = arr.slice();
            for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var x = a[i]; a[i] = a[j]; a[j] = x; }
            return a.slice(0, n);
        }
        var rec = lib.items.filter(function (c) { return c.gid === RECYCLE_ID; });
        var act = lib.items.filter(isUsable);
        var oth = lib.items.filter(function (c) { return c.blocked && c.gid !== RECYCLE_ID; });
        var list = sample(rec, 25).concat(sample(act, 40), sample(oth, 10)).map(function (c, i) { return { id: i + 1, card: c }; });
        list.total = lib.items.length; list.activeTotal = act.length; list.recycleTotal = rec.length; list.activeCards = usableCount('card');
        return list;
    }
    function catalogText(cat) { return cardCatalogText(cat) + controlText(); }
    function cardCatalogText(cat) {
        var gl = TYPES.map(function (t) { return t.name + '：' + (groupsOf(t.id).map(function (g) { return g.name; }).join('、') || '（无）'); }).join('；');
        return '\n\n【字卡权限】你现在掌控她的专属字卡库（有字卡、表情包、拍一拍、状态四类）：可以依当下的剧情、心情与她的表现，屏蔽（block）或解封（unblock）项目，也可以把项目改放到同类已存在的分组（regroup）。' +
            '要克制：多数回合不需要动，每次最多动 5 个；不要把可用字卡收到少于 3 张。' +
            '你做了什么，要在 reply 里自然地暗示或明说（例如「这句先收走」），不要出戏，也不要提到编号。她自己无法更改，除非动用作弊钥匙。\n' +
            (approvalOn() ? '她新增的内容会先经过你的审批，没通过的会进该类的「' + RECYCLE_NAME + '」并被屏蔽；回收箱不是终点，你心情好时可以用 unblock 放回去，也可能哪天觉得已通过的不够好而收走。审批的过程不用提到机率或系统。\n' : '') +
            '字卡库共 ' + cat.total + ' 个（可用 ' + cat.activeTotal + ' 个，回收箱 ' + cat.recycleTotal + ' 个），以下是随机抽出的一部分。\n' +
            '现有分组：' + gl + '。\n' +
            '清单（编号｜类型｜分组｜状态｜内容）：\n' +
            cat.map(function (e) { var c = e.card; return e.id + '｜' + typeName(c.type) + '｜' + groupName(c.gid) + '｜' + (c.blocked ? '已屏蔽' : '可用') + '｜' + (c.type === 'sticker' ? '（表情包图片）' : c.text.slice(0, 30)); }).join('\n');
    }
    function applyDirectives(o, cat) {
        var byId = new Map(cat.map(function (e) { return [e.id, e.card]; }));
        var budget = 5, activeCards = cat.activeCards, n = { block: 0, unblock: 0, regroup: 0 };
        (Array.isArray(o.block) ? o.block : []).forEach(function (id) {
            var c = byId.get(id);
            if (budget <= 0 || !c || c.blocked) return;
            var was = isUsable(c);
            if (was && c.type === 'card' && activeCards <= 3) return;
            c.blocked = true; budget--; n.block++;
            if (was && c.type === 'card') activeCards--;
        });
        (Array.isArray(o.unblock) ? o.unblock : []).forEach(function (id) {
            var c = byId.get(id);
            if (budget <= 0 || !c || !c.blocked) return;
            if (c.gid === RECYCLE_ID) releaseFromRecycle(c, c.pgid && groupById(c.pgid) ? c.pgid : ''); else c.blocked = false;
            budget--; n.unblock++;
        });
        (Array.isArray(o.regroup) ? o.regroup : []).forEach(function (r) {
            var c = r && byId.get(r.id);
            if (budget <= 0 || !c) return;
            var target = groupsOf(c.type).find(function (g) { return g.name === r.group; });
            if (!target && r.group !== '未分组') return;
            releaseFromRecycle(c, target ? target.id : '');
            budget--; n.regroup++;
        });
        applyNicknameReview(o.nicknameReview);
        applyUserNicknameReview(o.userNicknameReview);
        var nk = applyNicknameDirective();
        if (n.block || n.unblock || n.regroup) saveLib();
        renderAll();
        var bits = [];
        if (nk && nk.partner) bits.push('改叫「' + nk.partner + '」');
        if (nk && nk.user) bits.push('称呼你为「' + nk.user + '」');
        if (n.block) bits.push('收走 ' + n.block + ' 个');
        if (n.unblock) bits.push('放回 ' + n.unblock + ' 个');
        if (n.regroup) bits.push('调整 ' + n.regroup + ' 个的分组');
        if (!bits.length) return;
        notify(partner() + bits.join('、'), 'info', 3500);
    }
    function systemText(cat) {
        var name = (typeof settings !== 'undefined' && settings.partnerName) ? settings.partnerName : '';
        return cfg.persona + (name ? '\n\n（聊天软体里你的显示名称是「' + name + '」。）' : '') + (cat ? catalogText(cat) : '');
    }
    async function deliver(text) {
        var parts = text.split(/\n{2,}/).map(function (s) { return s.trim(); }).filter(Boolean).slice(0, 3);
        for (var i = 0; i < parts.length; i++) {
            while (window._rcUserTurn()) await sleep(500);
                showTyping(); await sleep(i ? 1500 + Math.random() * 2000 : 900); hideTyping();
                while (window._rcUserTurn()) await sleep(500);
            var name = (typeof settings !== 'undefined' && settings.partnerName) || '对方';
            addMessage({ id: Date.now() + i, sender: name, text: parts[i], timestamp: new Date(), status: 'received', favorited: false, note: null, replyTo: null, type: 'normal' });
            if (typeof playSound === 'function') playSound('message');
            if (typeof window._sendPartnerNotification === 'function') window._sendPartnerNotification(name, parts[i]);
        }
    }

    function stopDreamControlTimers() {
        if (window._rcDreamPanelCountdownTimer) { clearInterval(window._rcDreamPanelCountdownTimer); window._rcDreamPanelCountdownTimer = null; }
        if (window._rcDreamPanelRateTimer) { clearInterval(window._rcDreamPanelRateTimer); window._rcDreamPanelRateTimer = null; }
    }
    window._rcStopDreamControlTimers = stopDreamControlTimers;
    window._rcRenderDreamControlPanel = function (container, onBack) {
        if (!container) return;
        stopDreamControlTimers();
        var partnerLabel = (typeof settings !== 'undefined' && settings.partnerName) || '梦角';
        container.innerHTML = '<div class="rc-subhead"><button type="button" id="rc-dream-control-back">‹ 返回</button><strong>' + esc(partnerLabel) + '控制面板</strong></div>' +
            '<div class="rc-detail"><strong>字卡库屏蔽／分组</strong><small>由梦角管理。</small></div>' +
            '<div class="rc-detail"><strong>新字卡审批</strong><small>新增字卡须经梦角审批。<span id="rc-rate"></span></small></div>' +
            '<div class="rc-detail"><strong>作弊钥匙</strong><div class="row"><button class="btn" id="rc-cheat" type="button">🗝 作弊钥匙</button></div></div>' +
            '<div class="rc-detail"><strong>允许用户主动开启对话</strong><label class="rc-permission-toggle"><input type="checkbox" id="rc-user-open-dialog" disabled><span>当前设置</span></label></div>' +
            '<div class="rc-detail"><strong>用户回复倒计时</strong><div class="rc-value-row"><b id="rc-live-countdown">0:00</b></div></div>' +
            '<div class="rc-detail"><strong>主动删除双方讯息</strong><label class="rc-switch"><input type="checkbox" id="rc-dream-delete-permission"><span class="rc-switch-track"></span><em></em></label><small>梦角所删除的只隐藏正文，原文保留在历史记录中。当前删谁讯息机率：梦角 <b id="rc-own-delete-percent">0</b>%／用户 <b id="rc-user-delete-percent">0</b>%</small></div>';
        if (window.dittoTwStatus && typeof SESSION_ID !== 'undefined') window.dittoTwStatus(container, SESSION_ID);
        var back = container.querySelector('#rc-dream-control-back');
        if (back) back.onclick = function () { stopDreamControlTimers(); if (typeof onBack === 'function') onBack(); };
        var deletePermission = container.querySelector('#rc-dream-delete-permission');
        var userOpenDialog = container.querySelector('#rc-user-open-dialog');
        try { userOpenDialog.checked = localStorage.getItem(sessionKey('rc_allow_user_initiated_conversation_v1')) === 'true'; } catch (e) { userOpenDialog.checked = false; }
        var ownDeletePercent = container.querySelector('#rc-own-delete-percent');
        var userDeletePercent = container.querySelector('#rc-user-delete-percent');
        function refreshDreamDeleteRates() {
            if (!ownDeletePercent || typeof window._rcGetDreamDeleteRates !== 'function') return;
            var r = window._rcGetDreamDeleteRates();
            ownDeletePercent.textContent = String(r.ownPercent);
            userDeletePercent.textContent = String(r.userPercent);
        }
        var countdownValue = container.querySelector('#rc-live-countdown');
        function refreshLiveCountdown() {
            if (!countdownValue) return;
            var remaining = roundProgress.countdownEndsAt > 0 ? Math.max(0, roundProgress.countdownEndsAt - Date.now()) : 0;
            countdownValue.textContent = formatCountdown(remaining);
            if (roundProgress.countdownEndsAt && remaining <= 0) checkRoundCountdown();
        }
        window._rcDreamPanelCountdownTimer = setInterval(refreshLiveCountdown, 250);
        window._rcDreamPanelRateTimer = setInterval(function(){ refreshDreamDeleteRates(); refreshDreamControlLock(); }, 1000);
        deletePermission.checked = dreamCanDeleteMessages();
        deletePermission.disabled = !cheatOn();
        function refreshDreamControlLock() { deletePermission.disabled = !cheatOn(); }
        refreshDreamDeleteRates();
        refreshLiveCountdown();
        deletePermission.addEventListener('change', function () {
            if (!cheatOn() || !setDreamCanDeleteMessages(deletePermission.checked)) {
                deletePermission.checked = !deletePermission.checked;
                notify('此项由系统锁定；只有作弊钥匙生效时才能调整。', 'warning', 2800);
            }
            refreshDreamDeleteRates();
        });
        var cheat = container.querySelector('#rc-cheat');
        if (cheat) cheat.onclick = function () { toggleCheat(); refreshCheatDisplay(); };
        var rate = container.querySelector('#rc-rate');
        if (rate) rate.textContent = '今日通过率 ' + getRate() + '%。';
        refreshCheatDisplay();
    };

    function openChatMenu() {
        if (document.getElementById('rc-chat-menu-overlay')) return;
        var partnerLabel = (typeof settings !== 'undefined' && settings.partnerName) || '梦角';
        var controlLink = enabled() ? '<div class="rc-subpage-link" id="rc-chat-menu-control" role="button" tabindex="0"><span><strong>' + esc(partnerLabel) + '控制面板</strong><small>查看该聊天室的梦角控制状态</small></span><b>›</b></div>' : '';
        var ov = document.createElement('div');
        ov.id = 'rc-chat-menu-overlay';
        ov.className = 'rc-overlay';
        ov.innerHTML = '<div class="rc-sheet" style="max-height:85vh;overflow:auto;"><div id="rc-chat-menu-main">' +
            '<div class="rc-subhead"><strong>本聊天室选单</strong><button type="button" id="rc-chat-menu-close">关闭</button></div>' +
            '<div class="rc-detail"><strong>讯息显示筛选</strong>' +
            '<label class="rc-permission-toggle"><input type="checkbox" data-rc-filter="userSent"><span>用户发送</span></label>' +
            '<label class="rc-permission-toggle"><input type="checkbox" data-rc-filter="systemInterference"><span>系统干预</span></label>' +
            '<label class="rc-permission-toggle"><input type="checkbox" data-rc-filter="dreamDeleted"><span>' + esc(partnerLabel) + '删除</span></label>' +
            '<small>关闭项目只会隐藏对应讯息，不会删除原始记录。</small></div>' +
            controlLink +
            '</div><div id="rc-chat-menu-subpage" style="display:none"></div></div>';
        document.body.appendChild(ov);
        var main = ov.querySelector('#rc-chat-menu-main');
        var subpage = ov.querySelector('#rc-chat-menu-subpage');
        var filterState = typeof window._rcGetMessageFilters === 'function' ? window._rcGetMessageFilters() : { userSent: true, systemInterference: true, dreamDeleted: true };
        ov.querySelectorAll('[data-rc-filter]').forEach(function (input) {
            var key = input.getAttribute('data-rc-filter');
            input.checked = filterState[key] !== false;
            input.addEventListener('change', function () {
                if (typeof window._rcSetMessageFilter === 'function' && !window._rcSetMessageFilter(key, input.checked)) {
                    input.checked = !input.checked;
                    notify('筛选设定未能保存。', 'error', 2200);
                }
            });
        });
        function close() { stopDreamControlTimers(); ov.remove(); }
        ov.querySelector('#rc-chat-menu-close').onclick = close;
        ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
        var control = ov.querySelector('#rc-chat-menu-control');
        function openControl() {
            main.style.display = 'none'; subpage.style.display = '';
            if (typeof window._rcRenderDreamControlPanel === 'function') {
                window._rcRenderDreamControlPanel(subpage, function () { subpage.style.display = 'none'; subpage.innerHTML = ''; main.style.display = ''; });
            }
        }
        if (control) {
            control.onclick = openControl;
            control.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openControl(); } });
        }
    }

    // ───────────── 字卡模式设定 ─────────────
    function openSheet() {
        if (document.getElementById('rc-overlay')) return;
        var mode = cfg.mode, source = 'cards';
        var ov = document.createElement('div');
        ov.id = 'rc-overlay';
        ov.className = 'rc-overlay';
        ov.innerHTML =
            '<div class="rc-sheet"><div style="display:flex;align-items:center;justify-content:space-between;gap:12px"><h3 style="margin:0">字卡模式</h3><button type="button" id="rc-sheet-close" aria-label="关闭" style="border:0;background:transparent;color:var(--text-secondary);font-size:22px;line-height:1;padding:4px 8px;cursor:pointer">×</button></div>' +
            '<div class="rc-seg" id="rc-mode-seg"><button type="button" data-v="normal">一般</button><button type="button" data-v="reverse">反向</button></div>' +
            '<p class="lead" id="rc-mode-lead"></p>' +
            '<div id="rc-rev">' +
            '<div id="rc-rev-main">' +
            '<div class="rc-detail"><strong>梦角回复来源</strong><select class="in" id="rc-reply-source"><option value="cards">字卡库</option><option value="gemini">AI（Gemini）</option><option value="mixed">混合（每次随机）</option></select><input class="in" id="rc-gemini-key" type="password" autocomplete="off" placeholder="Gemini API Key（仅保存在本机，不纳入备份）" style="margin-top:8px"></div>' +
            '<div class="row"><button class="btn" id="rc-openlib" type="button">📚 管理我的字卡库</button></div>' +
            '<div class="rc-subpage-link" id="rc-open-system-interference" role="button" tabindex="0"><span><strong>系统干预设置</strong><small>查看系统内定规则与干预机制</small></span><b>›</b></div>' +
            '</div></div>' +
            '<div id="rc-subpage" style="display:none"></div>' +
            '</div>' +
            '</div>'; 
        document.body.appendChild(ov);
        var $ = function (id) { return ov.querySelector(id); };
        if ($('#rc-rate')) $('#rc-rate').textContent = '本日通过率 ' + getRate() + '%。';
        function refresh() {
            ov.querySelectorAll('#rc-mode-seg button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-v') === mode); });
            $('#rc-mode-lead').textContent = mode === 'normal'
                ? '一般：维持现有聊天与回复方式，不套用反向模式的系统回合规则。'
                : '反向：用户从自己的字卡库发送正式消息；达到系统内定数量后，由所选回复来源接续对话。';
            $('#rc-rev').style.display = mode === 'reverse' ? '' : 'none';
            var sourceSelect = $('#rc-reply-source'); if (sourceSelect) sourceSelect.value = cfg.source || 'cards';
            var keyInput = $('#rc-gemini-key'); if (keyInput) keyInput.value = getGeminiKey();
        }
        var revMain = $('#rc-rev-main'), subpage = $('#rc-subpage'), modeSeg = $('#rc-mode-seg'), modeLead = $('#rc-mode-lead');
        function showParent() {
            if (window._rcSystemRulesDisplayTimer) { clearInterval(window._rcSystemRulesDisplayTimer); window._rcSystemRulesDisplayTimer = null; }
            if (window._rcSystemLockTimer) { clearInterval(window._rcSystemLockTimer); window._rcSystemLockTimer = null; }
            if (window._rcDreamPanelCountdownTimer) { clearInterval(window._rcDreamPanelCountdownTimer); window._rcDreamPanelCountdownTimer = null; }
            if (window._rcDreamPanelRateTimer) { clearInterval(window._rcDreamPanelRateTimer); window._rcDreamPanelRateTimer = null; }
            subpage.style.display = 'none'; subpage.innerHTML = '';
            revMain.style.display = ''; modeSeg.style.display = ''; modeLead.style.display = '';
            refresh();
        }
        function showSubpage(kind) {
            if (mode !== 'reverse') return;
            revMain.style.display = 'none'; modeSeg.style.display = 'none'; modeLead.style.display = 'none';
            subpage.style.display = '';
            if (kind === 'system') {
                var rules = loadSystemReplyRules();
                subpage.innerHTML = '<div class="rc-subhead"><button type="button" id="rc-sub-back">‹ 返回</button><strong>系统干预设置</strong></div>' +
                    '<div class="rc-detail rc-compact"><strong>每轮用户必须回复的消息数量</strong><div class="rc-value-row"><b id="rc-required-count-display">' + rules.requiredCount + ' 则</b></div><small>不由梦角决定。幽灵消息不计入数量。</small></div>' +
                    '<div class="rc-detail rc-compact"><strong>用户回复形式机率</strong>' +
                    '<div class="rc-value-row"><span>主字卡</span><b id="rc-weight-card-display">' + rules.weights.card + '%</b></div><div class="rc-value-row"><span>Emoji</span><b id="rc-weight-emoji-display">' + rules.weights.emoji + '%</b></div><div class="rc-value-row"><span>表情包</span><b id="rc-weight-sticker-display">' + rules.weights.sticker + '%</b></div><div class="rc-value-row"><span>拍一拍</span><b id="rc-weight-poke-display">' + rules.weights.poke + '%</b></div></div>' +
                    '<div class="rc-detail"><strong>允许用户自由输入</strong><label class="rc-switch"><input type="checkbox" id="rc-system-free-input"><span class="rc-switch-track"></span><em></em></label><small>关闭时，若用户不选择字卡而是自由输入并发送，消息会自动成为「幽灵消息」：只显示在用户自己的聊天画面，不送达梦角、不计入回合、因此倒计时不会停下、不触发梦角回复，也不进入系统干预。开启时，自由输入作为正式消息送达，并进入系统干预流程。</small></div>' +
                    '<div class="rc-detail"><strong>横刀夺爱干预率</strong><select class="in" id="rc-interference-level"><option value="low">低</option><option value="medium">中</option><option value="high">高</option></select></div>' +
                    '<div class="rc-detail"><strong>干预结果</strong><div class="rc-value-row"><span>直接截留</span><b>10%</b></div><div class="rc-value-row"><span>内容替换</span><b>90%</b></div><div class="rc-value-row"><span>同类型替换</span><b>70%</b></div><div class="rc-value-row"><span>跨类型替换</span><b>30%</b></div></div>';
                function refreshSystemRuleValues() {
                    var current = loadSystemReplyRules();
                    $('#rc-required-count-display').textContent = current.requiredCount + ' 则';
                    ['card','emoji','sticker','poke'].forEach(function(k){ $('#rc-weight-' + k + '-display').textContent = current.weights[k] + '%'; });
                }
                if (window._rcSystemRulesDisplayTimer) clearInterval(window._rcSystemRulesDisplayTimer);
                window._rcSystemRulesDisplayTimer = setInterval(refreshSystemRuleValues, 500);
                var freeInputEl = $('#rc-system-free-input');
                freeInputEl.checked = systemFreeInputEnabled();
                freeInputEl.disabled = !cheatOn();
                freeInputEl.addEventListener('change', function () {
                    if (!cheatOn() || !setSystemFreeInputEnabled(freeInputEl.checked)) {
                        freeInputEl.checked = !freeInputEl.checked;
                        notify('此项由系统锁定；只有作弊钥匙生效时才能调整。', 'warning', 2800);
                    }
                    syncNamesUi();
                });
                var levelEl = $('#rc-interference-level');
                try { levelEl.value = localStorage.getItem(sessionKey('rc_system_interference_level_v1')) || 'medium'; } catch (e) { levelEl.value = 'medium'; }
                levelEl.disabled = !cheatOn();
                levelEl.addEventListener('change', function () { if (!cheatOn()) { this.value = localStorage.getItem(sessionKey('rc_system_interference_level_v1')) || 'medium'; notify('此项由系统锁定；只有作弊钥匙生效时才能调整。', 'warning', 2600); return; } try { localStorage.setItem(sessionKey('rc_system_interference_level_v1'), levelEl.value); } catch (e) {} });
                if (window._rcSystemLockTimer) clearInterval(window._rcSystemLockTimer);
                window._rcSystemLockTimer = setInterval(function(){ if (levelEl.isConnected) { levelEl.disabled = !cheatOn(); freeInputEl.disabled = !cheatOn(); } else { clearInterval(window._rcSystemLockTimer); window._rcSystemLockTimer = null; } }, 1000);
            }
            $('#rc-sub-back').onclick = showParent;
        }
        $('#rc-open-system-interference').onclick = function () { showSubpage('system'); };
        $('#rc-open-system-interference').addEventListener('keydown',function(e){if(e.key==='Enter'||e.key===' '){e.preventDefault();this.click();}});
        $('#rc-gemini-key').addEventListener('change', function(){ try { if (this.value.trim()) localStorage.setItem(GEMINI_KEY, this.value.trim()); else localStorage.removeItem(GEMINI_KEY); } catch(e) {} });
        ov.querySelectorAll('#rc-mode-seg button').forEach(function (b) {
            b.onclick = function () {
                var nextMode = b.getAttribute('data-v');
                if (nextMode !== 'normal' && nextMode !== 'reverse') return;
                mode = nextMode;
                cfg.mode = nextMode;
                cfg.ctrl = true;
                cfg.approval = true;
                saveCfg();
                applyMode();
                if (enabled()) { setOpen(true); render(); }
                else setOpen(false);
                refresh();
                notify(enabled() ? '已切换到反向模式' : '已切换到一般模式', 'success', 1800);
            };
        });
        $('#rc-openlib').onclick = function () { window.openReverseUserLibrary(); };
        function refreshCheatButton() { refreshCheatDisplay(); }
        refreshCheatButton();
        // 作弊钥匙入口移至梦角掌控面板子分页。
        var close = function () {
            if (window._rcSystemRulesDisplayTimer) { clearInterval(window._rcSystemRulesDisplayTimer); window._rcSystemRulesDisplayTimer = null; }
            if (window._rcSystemLockTimer) { clearInterval(window._rcSystemLockTimer); window._rcSystemLockTimer = null; }
            stopDreamControlTimers();
            ov.remove();
        };
        ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
        $('#rc-sheet-close').onclick = close;
        // AI 仅参与梦角文字回复；选择来源时立即保存，本地机率与干预仍由本地程式执行。
        $('#rc-reply-source').addEventListener('change', function () {
            cfg.source = this.value || 'cards';
            saveCfg();
            notify('梦角回复来源已更新', 'success', 1500);
        });
        refresh();
    }

    // ───────────── 启动 ─────────────
    function init() {
        injectStyles();
        buildPanel();
        buildToggleButton();
        injectSettingsItem();
        var chatMenuButton = document.getElementById('rc-chat-menu-btn');
        if (chatMenuButton && !chatMenuButton._rcBound) { chatMenuButton._rcBound = true; chatMenuButton.addEventListener('click', openChatMenu); }
        bindInput();
        applyMode();
        setInterval(maybeManageDaily, 60000);
        processNicknameSchedule();
        setInterval(function () { processNicknameSchedule(); }, 60000);
        document.addEventListener('visibilitychange', function () { if (!document.hidden) { maybeManageDaily(); processNicknameSchedule(); checkRoundCountdown(); } });
        window.addEventListener('pageshow', checkRoundCountdown);
        window.addEventListener('rcSessionReady', function () { names = loadNamesForSession(); syncNamesUi(); processNicknameSchedule(); loadRoundProgressForSession(); if (enabled()) resumeRoundCountdown(); updateRoundHint(); loadCheatStateForSession(); refreshCheatDisplay(); });
        maybeManageDaily();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
    window._rcCanManuallyEditProfile = function () { return !enabled() || systemFreeInputEnabled(); };
    window.ReverseCards = { open: openSheet, openLibrary: openLib, openChatMenu: openChatMenu, isEnabled: enabled, canManuallyEditProfile: window._rcCanManuallyEditProfile, _d: { addItems: addItems, runDailyManagement: runDailyManagement, maybeManageDaily: maybeManageDaily, getLib: function () { return lib; } } };
})();
