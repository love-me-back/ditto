/* 听哥碎念：听歌陪伴周记、时间线、统计与独立选择性备份 */
(function () {
    'use strict';
    const KEY = 'musicDiaryData_v1';
    const BACKUP_TYPE = 'music-diary-backup-v1';
    const CATEGORIES = [
        { id: 'weeks', label: '每周听歌日记', desc: '每周摘要、日期与听歌活动' },
        { id: 'timeline', label: '陪伴时间线', desc: '梦角加入／离开的分段及歌曲纪录' },
        { id: 'moods', label: '梦角心情纪录', desc: '当下由梦角明确选择的心情' },
        { id: 'preferences', label: '音乐偏好与留言', desc: '喜爱歌曲统计、随机留言与分享' },
        { id: 'quiz', label: '既有测验纪录（封存）', desc: '保留旧资料；小测验功能已暂时移出本页' }
    ];
    const DEFAULT = { version: 1, events: [], moodEvents: [], comments: [], preferences: [], quiz: [], achievements: [], recentLines: [], mutters: [] };
    let data = load();
    let activeSegment = null;
    let currentWeekOffset = 0;

    function load() {
        try { return Object.assign({}, DEFAULT, JSON.parse(localStorage.getItem(KEY) || '{}')); }
        catch (_) { return JSON.parse(JSON.stringify(DEFAULT)); }
    }
    function save() { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { console.warn('[听哥碎念] 储存失败', e); } }
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
    function dateKey(d) { const x = new Date(d); return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0'); }
    function weekStart(date) { const d = new Date(date); d.setHours(0,0,0,0); const day = (d.getDay()+6)%7; d.setDate(d.getDate()-day); return d; }
    function weekKey(date) { return dateKey(weekStart(date)); }
    function fmtDuration(ms) { const m = Math.max(0, Math.round(ms/60000)); return m >= 60 ? `${Math.floor(m/60)}小时${m%60}分` : `${m}分钟`; }
    function getSong() {
        const title = document.getElementById('music-title')?.textContent?.trim();
        const sub = document.getElementById('music-subtitle')?.textContent?.trim();
        return { title: title || '未命名歌曲', artist: sub || '' };
    }
    function isCompanionActive() { return !!window.__musicDiaryCompanionActive; }
    function closeSegment(reason) {
        if (!activeSegment) return;
        const base = activeSegment;
        const end = Date.now();
        if (end - base.start < 10000) { activeSegment = null; return; }
        let cursor = base.start;
        while (cursor < end) {
            const nextDay = new Date(cursor); nextDay.setHours(24, 0, 0, 0);
            const chunkEnd = Math.min(end, nextDay.getTime());
            if (chunkEnd > cursor) data.events.push({ id: base.id + '_' + cursor, start: cursor, end: chunkEnd, song: base.song, artist: base.artist, week: weekKey(new Date(cursor)), reason: reason || 'paused' });
            cursor = chunkEnd;
        }
        activeSegment = null; save();
    }
    function syncPlayback(playing) {
        if (playing && isCompanionActive()) {
            if (!activeSegment) { const song = getSong(); activeSegment = { id: 'seg_'+Date.now()+'_'+Math.random().toString(36).slice(2,7), start: Date.now(), end: null, song: song.title, artist: song.artist, week: weekKey(new Date()), reason: 'playing' }; }
        } else closeSegment(playing ? 'companion-left' : 'paused');
    }
    function songChanged() { closeSegment('song-changed'); listen = null; }
    // 陪听时，梦角边听边在播放器里发 1–3 条字卡
    let listen = null, thoughtTimer = null;
    setInterval(() => {
        if (!activeSegment) return;
        if (!listen || listen.song !== activeSegment.song) {
            const n = 1 + Math.floor(Math.random() * 3);
            listen = { song: activeSegment.song, sec: 0, plan: Array.from({ length: n }, () => 12 + Math.floor(Math.random() * 150)).sort((a, b) => a - b) };
        }
        listen.sec++;
        if (!listen.plan.length || listen.sec < listen.plan[0]) return;
        listen.plan.shift();
        const pool = replyPool(); if (!pool.length) return;
        const text = pool[Math.floor(Math.random() * pool.length)];
        data.mutters = (data.mutters || []).concat({ id: 'mu_' + Date.now(), at: Date.now(), song: activeSegment.song, text }).slice(-600);
        save();
        const box = document.getElementById('music-live-thought');
        if (!box) return;
        document.getElementById('music-live-thought-name').textContent = (typeof settings !== 'undefined' && settings.partnerName) || '梦角';
        document.getElementById('music-live-thought-text').textContent = text;
        box.style.display = '';
        clearTimeout(thoughtTimer); thoughtTimer = setTimeout(() => { box.style.display = 'none'; }, 9000);
    }, 1000);
    function setCompanion(active, source) {
        window.__musicDiaryCompanionActive = !!active;
        if (!active) closeSegment('companion-left');
        else if (document.getElementById('player')?.classList.contains('playing')) syncPlayback(true);
        if (active && source === 'join') addComment('join');
    }
    window._musicDiarySetCompanion = setCompanion;
    window._musicDiaryPlayback = syncPlayback;
    window._musicDiarySongChanged = songChanged;

    function replyPool() {
        const all = Array.isArray(window._customReplies) ? window._customReplies : (Array.isArray(window.customReplies) ? window.customReplies : []);
        let disabled = []; try { disabled = JSON.parse(localStorage.getItem('disabledReplyItems') || '[]'); } catch (_) {}
        const disabledByGroup = new Set();
        (window.customReplyGroups || []).forEach(group => { if (group && group.disabled && Array.isArray(group.items)) group.items.forEach(item => disabledByGroup.add(item)); });
        return all.map(x => String(x || '').trim()).filter(x => x && !disabled.includes(x) && !disabledByGroup.has(x));
    }
    function addComment(kind) {
        const pool = replyPool();
        if (!pool.length) return '';
        const candidates = pool.filter(x => !data.recentLines.includes(x));
        const source = candidates.length ? candidates : pool;
        const line = source[Math.floor(Math.random()*source.length)];
        data.recentLines.push(line); data.recentLines = data.recentLines.slice(-12);
        data.comments.push({ at: Date.now(), week: weekKey(new Date()), kind, text: line, source: 'reply-card', song: getSong().title });
        save();
        return line;
    }
    window._musicDiaryPartnerFavorite = function(songTitle) {
        const song = String(songTitle || '').trim();
        if (!song || data.preferences.some(p => p.song === song)) return false;
        data.preferences.push({ song, at: Date.now(), source: 'partner' });
        save();
        if (document.getElementById('music-diary-modal')?.classList.contains('active')) render();
        return true;
    };
    function ensureWeeklyComments() {
        const key = weekKey(new Date());
        const pool = replyPool();
        if (!pool.length || data.comments.some(c => c.week === key && pool.includes(c.text))) return;
        const count = 1 + Math.floor(Math.random() * Math.min(3, pool.length));
        const copy = pool.slice();
        for (let i = 0; i < count && copy.length; i++) {
            const line = copy.splice(Math.floor(Math.random() * copy.length), 1)[0];
            data.comments.push({ at: Date.now() + i, week: key, kind: 'weekly-mutter', text: line, source: 'reply-card', song: getSong().title });
            data.recentLines.push(line);
        }
        data.recentLines = data.recentLines.slice(-12);
        save();
    }
    function recordMood(mood, note) {
        data.moodEvents.push({ at: Date.now(), week: weekKey(new Date()), mood, note: String(note || '').slice(0,180), song: getSong().title });
        save(); render();
    }
    function weekBounds(offset) { const d = new Date(); d.setDate(d.getDate() + offset*7); const start = weekStart(d); const end = new Date(start); end.setDate(end.getDate()+6); return { start, end, key: dateKey(start) }; }
    function allSegments() { return data.events.concat(activeSegment ? [Object.assign({}, activeSegment, { end: Date.now() })] : []); }
    function statsForWeek(key) {
        const segs = allSegments().filter(e => weekKey(new Date(e.start)) === key);
        const total = segs.reduce((n,e)=>n+Math.max(0,(e.end||Date.now())-e.start),0);
        const songs = {}; segs.forEach(e => { songs[e.song]=(songs[e.song]||0)+Math.max(0,(e.end||Date.now())-e.start); });
        const top = Object.entries(songs).sort((a,b)=>b[1]-a[1]).slice(0,5);
        const moods = data.moodEvents.filter(e=>e.week===key);
        const comments = data.comments.filter(e=>e.week===key);
        const days = {};
        segs.forEach(e=>{ const k=dateKey(e.start); days[k]=(days[k]||0)+Math.max(0,(e.end||Date.now())-e.start); });
        return { segs, total, top, moods, comments, days };
    }
    function open() {
        let modal = document.getElementById('music-diary-modal');
        if (!modal) { modal = document.createElement('div'); modal.id='music-diary-modal'; modal.className='modal'; modal.innerHTML='<div class="modal-content" style="max-width:760px;max-height:90vh;overflow:auto;"><div class="modal-title"><i class="fas fa-headphones"></i><span>听哥碎念</span></div><div id="music-diary-content"></div><div class="modal-buttons"><button class="modal-btn modal-btn-secondary" id="music-diary-close">关闭</button></div></div>'; document.body.appendChild(modal); modal.querySelector('#music-diary-close').onclick=()=>window.hideModal?hideModal(modal):modal.classList.remove('active'); }
        render(); if (window.showModal) showModal(modal); else modal.classList.add('active');
    }
    function render() {
        const host=document.getElementById('music-diary-content'); if(!host) return;
        if (currentWeekOffset === 0) ensureWeeklyComments();
        const w=weekBounds(currentWeekOffset), s=statsForWeek(w.key), days=[];
        for(let i=0;i<7;i++){const d=new Date(w.start);d.setDate(d.getDate()+i);days.push(d);}
        const max=Math.max(1,...Object.values(s.days));
        const archiveWeeks=Array.from(new Set(allSegments().map(e=>weekKey(new Date(e.start))).concat([weekKey(new Date())]))).sort().reverse();
        const archiveOptions=archiveWeeks.map(k=>{const d=new Date(k+'T00:00:00');const end=new Date(d);end.setDate(end.getDate()+6);return `<option value="${k}" ${k===w.key?'selected':''}>${d.getFullYear()}年${d.getMonth()+1}月 · ${d.getDate()}–${end.getDate()}日</option>`;}).join('');
        const dailyBars=days.map(d=>{const value=s.days[dateKey(d)]||0;return `<div style="flex:1;min-width:0;text-align:center"><div style="height:58px;display:flex;align-items:end;background:var(--primary-bg);border-radius:6px;overflow:hidden"><i style="display:block;width:100%;height:${Math.max(2,value/max*100)}%;background:var(--accent-color);opacity:.8"></i></div><small style="display:block;color:var(--text-secondary);font-size:10px;margin-top:4px">${d.getDate()}</small></div>`;}).join('');
        const hm=t=>new Date(t).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});
        const timeline=days.map(d=>{const k=dateKey(d), list=s.segs.filter(e=>dateKey(e.start)===k&&(e.end||Date.now())-e.start>=10000).sort((x,y)=>x.start-y.start).filter((e,i,all)=>!i||all[i-1].song!==e.song||e.start-all[i-1].end>600000);
            const rows=list.map((e,i)=>{const until=list[i+1]?list[i+1].start:Infinity;return `<div style="padding:3px 0;font-size:12px;line-height:1.5"><span style="opacity:.55;margin-right:8px">${hm(e.start)}</span>${esc(e.song)}${(data.mutters||[]).filter(m=>m.song===e.song&&m.at>=e.start&&m.at<until&&dateKey(m.at)===k).map(m=>`<div style="padding-left:44px;opacity:.75">${esc(m.text)}</div>`).join('')}</div>`;}).join('');
            return `<details class="md-day"><summary>${d.toLocaleDateString('zh-CN',{month:'numeric',day:'numeric',weekday:'short'})}<span>${list.length} 首</span><i class="fas fa-chevron-down"></i></summary>${rows||'<div class="md-empty">没有记录</div>'}</details>`;}).join('');
        const top=s.top.length?s.top.map(([name,ms],i)=>`<div class="md-rank"><span>${i+1}. ${esc(name)}</span><b>${fmtDuration(ms)}</b></div>`).join(''):'<div class="md-empty">本周还没有陪听歌曲。</div>';
        const monthStart=new Date(w.start.getFullYear(),w.start.getMonth(),1), monthEnd=new Date(w.start.getFullYear(),w.start.getMonth()+1,1);
        const segments=allSegments();
        const monthSegs=segments.filter(e=>e.start>=monthStart.getTime()&&e.start<monthEnd.getTime());
        const monthTotal=monthSegs.reduce((n,e)=>n+Math.max(0,(e.end||Date.now())-e.start),0), daysInMonth=new Date(w.start.getFullYear(),w.start.getMonth()+1,0).getDate();
        const lifetimeTotal=segments.reduce((n,e)=>n+Math.max(0,(e.end||Date.now())-e.start),0);
        const availableCards = new Set(replyPool());
        const comments=s.comments.filter(c => availableCards.has(c.text)).slice(-3).reverse().map(c=>`<div class="md-quote"><small>${new Date(c.at).toLocaleDateString()} · ${esc(c.song)}</small>${esc(c.text)}</div>`).join('')||'<div class="md-empty">本周暂时没有可用字卡碎念。</div>';
        host.innerHTML=`<style>
        #music-diary-content{color:var(--text-primary)}.md-current-week{display:inline-block;padding:2px 6px;border-radius:999px;background:var(--accent-color);color:#fff;font-size:10px;font-weight:700;line-height:1.5}.md-weeknav{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:10px 0 14px}.md-weeknav button,.md-action{border:1px solid var(--border-color);background:var(--secondary-bg);color:var(--text-primary);border-radius:10px;padding:8px 11px;cursor:pointer}.md-weeknav strong{font-size:13px}.md-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.md-card{background:var(--secondary-bg);border:1px solid var(--border-color);border-radius:14px;padding:12px;min-width:0}.md-card small{display:block;color:var(--text-secondary);font-size:11px}.md-card b{font-size:19px;display:block;margin-top:5px}.md-section{font-weight:800;font-size:13px;margin:18px 0 9px}.md-day{border:1px solid var(--border-color);border-radius:11px;margin:7px 0;background:var(--secondary-bg);overflow:hidden}.md-day summary{list-style:none;padding:11px;display:flex;gap:8px;align-items:center;cursor:pointer;font-size:12px;font-weight:700}.md-day summary span{margin-left:auto;color:var(--text-secondary);font-weight:500}.md-event{padding:9px 12px;border-top:1px solid var(--border-color);font-size:12px}.md-event small{display:block;color:var(--text-secondary);margin-top:4px}.md-empty{padding:10px;color:var(--text-secondary);font-size:12px}.md-rank{display:flex;justify-content:space-between;gap:10px;padding:8px 0;border-bottom:1px solid var(--border-color);font-size:12px}.md-mood-row{display:flex;align-items:center;gap:8px;font-size:12px;margin:8px 0}.md-mood-row span{width:62px}.md-mood-row div{flex:1;height:7px;background:var(--border-color);border-radius:9px;overflow:hidden}.md-mood-row i{height:100%;display:block;background:var(--accent-color);border-radius:9px}.md-mood-row b{width:16px;text-align:right}.md-quote{background:var(--secondary-bg);border-radius:10px;padding:10px;margin:7px 0;font-size:12px;line-height:1.6}.md-quote small{display:block;color:var(--text-secondary);margin-bottom:4px}.md-tools{display:flex;flex-wrap:wrap;gap:7px}.md-backup{border:1px solid var(--border-color);border-radius:13px;padding:12px}.md-backup-fold{border:1px solid var(--border-color);border-radius:13px;margin-top:18px;overflow:hidden}.md-backup-fold>summary{list-style:none;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;cursor:pointer;font-size:13px;font-weight:800;background:var(--secondary-bg)}.md-backup-fold>summary::-webkit-details-marker{display:none}.md-backup-fold[open]>summary{border-bottom:1px solid var(--border-color)}.md-backup-actions{display:flex;gap:9px;padding:12px}.md-backup-actions .md-action{flex:1;min-height:42px;font-weight:700}.md-backup-page{position:fixed;inset:0;z-index:1000001;background:var(--primary-bg);color:var(--text-primary);display:flex;flex-direction:column;padding: max(18px,env(safe-area-inset-top)) 16px max(18px,env(safe-area-inset-bottom));overflow:auto}.md-backup-page-inner{width:min(620px,100%);margin:0 auto}.md-backup-page-head{display:flex;align-items:center;gap:10px;margin-bottom:16px}.md-backup-page-head h3{font-size:16px;margin:0;flex:1}.md-backup-page .md-action.primary{background:var(--accent-color);color:white;border-color:var(--accent-color)}.md-cat{display:flex;align-items:flex-start;gap:9px;padding:9px 0;border-bottom:1px solid var(--border-color);font-size:12px}.md-cat small{display:block;color:var(--text-secondary);margin-top:2px}.md-cat input{accent-color:var(--accent-color);margin-top:3px}.md-quiz{padding:12px;border:1px solid var(--border-color);border-radius:12px;font-size:12px}.md-quiz button{display:block;width:100%;text-align:left;margin-top:7px;padding:9px;border:1px solid var(--border-color);border-radius:9px;background:var(--secondary-bg);color:var(--text-primary)}@media(max-width:520px){.md-grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:5px}.md-grid .md-card{padding:8px 6px}.md-grid .md-card small{font-size:10px;line-height:1.25}.md-grid .md-card b{font-size:clamp(12px,3.6vw,16px);overflow-wrap:anywhere;margin-top:4px}}
        </style>
        <div class="md-weeknav"><button id="md-prev">‹ 前一周</button><div style="text-align:center;min-width:0"><div style="display:flex;align-items:center;justify-content:center;gap:6px;flex-wrap:wrap"><strong>${w.start.toLocaleDateString('zh-HK')} — ${w.end.toLocaleDateString('zh-HK')}</strong>${currentWeekOffset===0?'<span class="md-current-week">本周</span>':''}</div><select id="md-archive" aria-label="按月份查看周记" style="display:block;max-width:190px;margin:5px auto 0;padding:5px;border:1px solid var(--border-color);border-radius:8px;background:var(--secondary-bg);color:var(--text-primary);font-size:11px">${archiveOptions}</select></div><button id="md-next" ${currentWeekOffset>=0?'hidden disabled':''}>后一周 ›</button></div>
        <div class="md-grid"><div class="md-card"><small>总时长</small><b>${fmtDuration(lifetimeTotal)}</b></div><div class="md-card"><small>本周日均</small><b>${fmtDuration(s.total/7)}</b></div><div class="md-card"><small>本月日均</small><b>${fmtDuration(monthTotal/daysInMonth)}</b></div></div>
        <div class="md-tools" style="margin-top:9px"><button class="md-action" id="md-presence">${isCompanionActive()?'梦角暂时离开陪听':'梦角重新加入陪听'}</button></div>
        <div class="md-section">每日陪听时长</div><div class="md-card"><div style="display:flex;gap:7px;align-items:end">${dailyBars}</div><small style="margin-top:7px;color:var(--text-secondary)">按实际梦角陪听片段计算；暂停或离开期间不计入。</small></div>
        <div class="md-section">本周最常一起听的 TOP 5</div><div class="md-card">${top}</div>
        <div class="md-section">梦角偏爱歌单</div><div class="md-card">${data.preferences.length?data.preferences.slice(-8).reverse().map(p=>`<div class="md-rank"><span>♥ ${esc(p.song)}</span><small>${new Date(p.at).toLocaleDateString()}</small></div>`).join(''):'<div class="md-empty">梦角尚未自主收藏歌曲；可在聊天设置中开放偏爱歌单权限。</div>'}</div>
        <div class="md-tools" style="margin-top:9px"><button class="md-action" id="md-add-mood">＋ 记录梦角此刻心情</button></div>
        <div class="md-section">本周听歌时间线</div>${timeline}
        <div class="md-section">梦角本周碎念</div>${comments}
        <details class="md-backup-fold"><summary><span>资料备份与还原</span><i class="fas fa-chevron-down"></i></summary><div class="md-backup-actions"><button class="md-action" id="md-export-open"><i class="fas fa-file-export"></i> 汇出备份</button><button class="md-action" id="md-import-open"><i class="fas fa-file-import"></i> 汇入备份</button><input id="md-import-file" type="file" accept=".json,application/json" hidden></div></details>`;
        host.querySelector('#md-prev').onclick=()=>{currentWeekOffset--;render();}; host.querySelector('#md-next').onclick=()=>{if(currentWeekOffset<0)currentWeekOffset++;render();};
        host.querySelector('#md-archive').onchange=e=>{const target=new Date(e.target.value+'T00:00:00');const now=weekStart(new Date());const chosen=weekStart(target);currentWeekOffset=Math.round((chosen-now)/(7*86400000));render();};
        host.querySelector('#md-presence').onclick=()=>{if(window._musicTogetherSetPresence)window._musicTogetherSetPresence(!isCompanionActive());else setCompanion(!isCompanionActive(),'manual');render();};
        host.querySelector('#md-add-mood').onclick=()=>showMoodPicker();
        host.querySelector('#md-export-open').onclick=()=>showBackupPage('export');
        host.querySelector('#md-import-open').onclick=()=>host.querySelector('#md-import-file').click();
        host.querySelector('#md-import-file').onchange=e=>{previewImport(e.target.files?.[0]);e.target.value='';};
    }
    function categoryMarkup(selected) { return CATEGORIES.map(c=>`<label class="md-cat"><input type="checkbox" data-cat="${c.id}" ${selected.includes(c.id)?'checked':''}><span><b>${c.label}</b><small>${c.desc}</small></span></label>`).join('')+'<div class="md-tools" style="margin:8px 0"><button class="md-action" data-select="all">全选</button><button class="md-action" data-select="none">全不选</button></div>'; }
    function wireSelect(root) { root.querySelectorAll('[data-select]').forEach(b=>b.onclick=()=>root.querySelectorAll('[data-cat]').forEach(c=>c.checked=b.dataset.select==='all')); }
    function showMoodPicker() {
        const moods=['愉快','平静','专注','慵懒','感伤','烦躁','思念','疲倦','期待','不安'];
        const overlay=document.createElement('div'); overlay.style.cssText='position:fixed;inset:0;z-index:1000000;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;padding:18px';
        overlay.innerHTML=`<div style="width:min(380px,100%);background:var(--primary-bg);border:1px solid var(--border-color);border-radius:18px;padding:18px;color:var(--text-primary)"><b>由梦角选择此刻的心情</b><p style="font-size:11px;color:var(--text-secondary)">这是明确选择的纪录，不会根据歌名或你的心情推断。</p><div style="display:flex;flex-wrap:wrap;gap:7px;margin:12px 0">${moods.map(m=>`<button data-mood="${m}" style="padding:8px 10px;border-radius:20px;border:1px solid var(--border-color);background:var(--secondary-bg);color:var(--text-primary)">${m}</button>`).join('')}</div><input id="md-mood-note" placeholder="补充一句（可留空）" style="width:100%;box-sizing:border-box;padding:9px;border:1px solid var(--border-color);border-radius:9px;background:var(--secondary-bg);color:var(--text-primary)"><button id="md-mood-cancel" class="md-action" style="margin-top:10px">取消</button></div>`;
        document.body.appendChild(overlay); overlay.querySelector('#md-mood-cancel').onclick=()=>overlay.remove(); overlay.querySelectorAll('[data-mood]').forEach(b=>b.onclick=()=>{recordMood(b.dataset.mood,overlay.querySelector('#md-mood-note').value);overlay.remove();});
    }
    function selectedIds(root) { return Array.from(root.querySelectorAll('[data-cat]:checked')).map(x=>x.dataset.cat); }
    function showBackupPage(mode, payload) {
        document.getElementById('md-backup-page')?.remove();
        const page=document.createElement('div'); page.id='md-backup-page'; page.className='md-backup-page';
        const isExport=mode==='export';
        const present=isExport?CATEGORIES:CATEGORIES.filter(c=>payload?.categories?.includes(c.id));
        const selected=present.map(c=>c.id);
        const counts=payload?{weeks:(payload.data.events||[]).length,timeline:(payload.data.events||[]).length,moods:(payload.data.moodEvents||[]).length,preferences:(payload.data.comments||[]).length+(payload.data.preferences||[]).length,quiz:(payload.data.quiz||[]).length+(payload.data.achievements||[]).length}:{};
        page.innerHTML=`<div class="md-backup-page-inner"><div class="md-backup-page-head"><button class="md-action" id="md-backup-back">‹ 返回</button><h3>${isExport?'汇出备份':'汇入备份'}</h3></div><p style="font-size:12px;color:var(--text-secondary);line-height:1.6">${isExport?'选择要放进备份档的资料类别。':'备份档已读取。选择要还原的类别；汇入选择与汇出选择互不影响，未勾选的资料不会被修改。'}</p><div id="md-backup-cats">${categoryMarkup(selected)}</div>${payload?`<div class="md-backup" style="margin-top:12px"><b style="font-size:12px">备份档内容预览</b><div style="font-size:12px;color:var(--text-secondary);margin-top:7px">${present.map(c=>`${c.label}：${counts[c.id]||0} 笔`).join('<br>')}</div></div>`:''}<div id="md-backup-result"></div><div style="display:flex;gap:9px;margin-top:16px"><button class="md-action primary" id="md-backup-go" style="flex:1">${isExport?'汇出所选资料':'预览还原结果'}</button></div></div>`;
        document.body.appendChild(page);
        wireSelect(page.querySelector('#md-backup-cats'));
        page.querySelector('#md-backup-back').onclick=()=>page.remove();
        page.querySelector('#md-backup-go').onclick=()=>{
            const ids=selectedIds(page.querySelector('#md-backup-cats'));
            const result=page.querySelector('#md-backup-result');
            if(!ids.length){result.innerHTML='<p style="font-size:12px;color:#c55">请至少选择一个资料类别。</p>';return;}
            if(isExport){exportSelected(ids);page.remove();return;}
            const plan=ids.map(id=>{const incoming=id==='preferences'?(payload.data.comments||[]).concat(payload.data.preferences||[]):(payload.data[id==='weeks'||id==='timeline'?'events':id==='moods'?'moodEvents':id]||[]);const existing=(id==='weeks'||id==='timeline'?data.events:id==='moods'?data.moodEvents:id==='preferences'?data.comments.concat(data.preferences):data[id])||[];const oldIds=new Set(existing.map(x=>x.id||`${x.at||x.start}-${x.song||''}`));const add=incoming.filter(x=>!oldIds.has(x.id||`${x.at||x.start}-${x.song||''}`)).length;return {id,add,total:incoming.length};});
            result.innerHTML=`<div class="md-backup" style="margin-top:12px"><b style="font-size:12px">还原前确认</b><div style="font-size:12px;line-height:1.8;margin-top:7px">${plan.map(x=>`${CATEGORIES.find(c=>c.id===x.id).label}：新增 ${x.add} 笔、合并 0 笔、略过重复 ${x.total-x.add} 笔`).join('<br>')}</div><p style="font-size:11px;color:var(--text-secondary);margin:8px 0 0">采追加方式汇入，不覆盖既有纪录；未勾选类别完全不会修改。</p><button class="md-action primary" id="md-backup-apply" style="width:100%;margin-top:10px">确认汇入所选资料</button></div>`;
            result.querySelector('#md-backup-apply').onclick=()=>{applyImport(payload,ids);page.remove();};
        };
    }
    function exportSelected(ids) {
        const payload={type:BACKUP_TYPE,version:1,createdAt:new Date().toISOString(),categories:ids,data:{}};
        ids.forEach(id=>{if(id==='weeks'||id==='timeline')payload.data.events=data.events; if(id==='timeline')payload.data.mutters=data.mutters; if(id==='weeks')payload.data.weekIndex=true; if(id==='moods')payload.data.moodEvents=data.moodEvents; if(id==='preferences') {payload.data.comments=data.comments;payload.data.preferences=data.preferences;payload.data.recentLines=data.recentLines;} if(id==='quiz'){payload.data.quiz=data.quiz;payload.data.achievements=data.achievements;}});
        const json=JSON.stringify(payload,null,2), fileName='听哥碎念备份-'+dateKey(new Date())+'.json';
        if (typeof exportDataToMobileOrPC === 'function') exportDataToMobileOrPC(json, fileName);
        else { const blob=new Blob([json],{type:'application/json'}), url=URL.createObjectURL(blob), a=document.createElement('a'); a.href=url;a.download=fileName;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000); }
    }
    async function previewImport(file) {
        if(!file)return;
        try { const payload=JSON.parse(await file.text()); if(payload.type!==BACKUP_TYPE||!payload.data)throw new Error('这不是听哥碎念备份档。'); showBackupPage('import',payload); }
        catch(e){alert(e.message||'无法读取备份档');}
    }
    function mergeUnique(existing,incoming){const seen=new Set(existing.map(x=>x.id||`${x.at||x.start}-${x.song||''}`));const added=[];(incoming||[]).forEach(x=>{const key=x.id||`${x.at||x.start}-${x.song||''}`;if(!seen.has(key)){seen.add(key);added.push(x);}});return existing.concat(added);}
    function applyImport(payload,ids){
        ids.forEach(id=>{const src=payload.data;if(id==='weeks'||id==='timeline')data.events=mergeUnique(data.events,src.events||[]);if(id==='timeline')data.mutters=mergeUnique(data.mutters||[],src.mutters||[]);if(id==='moods')data.moodEvents=mergeUnique(data.moodEvents,src.moodEvents||[]);if(id==='preferences'){data.comments=mergeUnique(data.comments,src.comments||[]);data.preferences=mergeUnique(data.preferences,src.preferences||[]);data.recentLines=(data.recentLines||[]).concat(src.recentLines||[]).slice(-12);}if(id==='quiz'){data.quiz=mergeUnique(data.quiz,src.quiz||[]);data.achievements=Array.from(new Set(data.achievements.concat(src.achievements||[])));}});
        save();render();const r=document.getElementById('md-import-preview');if(r)r.insertAdjacentHTML('beforeend','<p style="font-size:12px;color:var(--accent-color)">已汇入所选资料；未勾选类别保持不变。</p>');
    }
    function initEntry(){
        const advanced=document.querySelector('#advanced-modal .settings-item-list'); if(!advanced||document.getElementById('music-diary-function'))return;
        const item=document.createElement('div');item.className='settings-item';item.id='music-diary-function';item.innerHTML='<i class="fas fa-headphones"></i><span>听哥碎念</span>';item.addEventListener('click',()=>{const m=document.getElementById('advanced-modal');if(window.hideModal)hideModal(m);open();});
        const mood=document.getElementById('mood-function'); if(mood&&mood.parentNode===advanced)mood.insertAdjacentElement('afterend',item);else advanced.appendChild(item);
    }
    document.addEventListener('DOMContentLoaded',initEntry); setTimeout(initEntry,700); setTimeout(initEntry,1800);
    // 页面关闭时封存当前陪听片段，避免遗失最后一段。
    window.addEventListener('pagehide',()=>closeSegment('pagehide'));
    window.addEventListener('beforeunload',()=>closeSegment('beforeunload'));
})();
