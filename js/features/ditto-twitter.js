/* DITTO Twitto：本机模拟的社交主页，路人账号全部为虚拟 */
(function(){
const home=document.getElementById('ditto-home-screen');if(!home)return;
const HOUR=36e5,KEY=()=>APP_PREFIX+'dittoTwitter';
const el=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e};
const btn=(c,x,f)=>{const b=el('button',c,x);b.type='button';b.onclick=f;return b};
const rnd=(a,b)=>a+Math.random()*(b-a),int=(a,b)=>Math.floor(rnd(a,b+1)),pick=a=>a[Math.floor(Math.random()*a.length)];
const lines=s=>String(s||'').split('\n').map(x=>x.trim()).filter(Boolean);
const wan=n=>n>=1e4?(n/1e4).toFixed(2).replace(/\.?0+$/,'')+'万':Math.round(n).toLocaleString('en-US');
const color=h=>{let n=0;for(const c of h)n=(n*31+c.codePointAt(0))%360;return `hsl(${n} 24% 56%)`};
const LIB=window.DITTO_FANLIB;
let data=null,view=null,busy=false,cur='me';
const save=()=>window._dittoTwFrozen?Promise.resolve():localforage.setItem(KEY(),data);
/* ── 单独备份 Twitto ── */
async function exportTwitter(){
  await load();
  const blob=new Blob([JSON.stringify({type:'ditto-twitter',version:1,sessions:sessionList.map(s=>({id:s.id,name:s.name})),data})],{type:'application/json'});
  const a=el('a');a.href=URL.createObjectURL(blob);a.download='ditto-twitto-'+new Date().toISOString().slice(0,10)+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),4000);
}
async function importTwitter(file){
  let pack;try{pack=JSON.parse(await file.text())}catch(e){return alert('读取失败：这不是有效的备份文件')}
  const d=pack&&pack.data;if(!pack||pack.type!=='ditto-twitter'||!d||!d.acc||!d.acc.me||!Array.isArray(d.tweets))return alert('这不是 Twitto 单独备份文件');
  let text=JSON.stringify(d),lost=[];
  (pack.sessions||[]).forEach(o=>{if(sessionList.some(s=>s.id===o.id))return;const m=sessionList.find(s=>s.name===o.name);if(m)text=text.split(o.id).join(m.id);else if(d.acc[o.id])lost.push(o.name)});
  if(!confirm('导入会覆盖现在的 Twitto 资料。'+(lost.length?'\n以下角色在本机找不到，其帐号与推文不会保留：'+lost.join('、')+'。请先建立同名角色。':'')+'\n确定导入？'))return;
  data=JSON.parse(text);data.lib=data.lib||{...LIB};data.fans=data.fans||[];await save();data=null;await load();show(()=>profile('me'));alert('Twitto 备份已导入');
}
window.dittoTwitterExport=exportTwitter;
const sget=(id,k)=>localforage.getItem(APP_PREFIX+id+'_'+k);
const modeOf=n=>n>7000?'star':n>1000?'small':'normal';
const MODE={normal:'普通人',small:'小有名气',star:'万人迷'};
const DAY=24*HOUR,FIVE=3e5;
const newRamp=()=>{const total=int(0,6742);return{at:Date.now(),total,first:Math.round(total*rnd(.1,.3)),given:0}};
const freshMode=()=>({mode:'normal',followers:0,nextAt:0,boost:0,ramp:newRamp(),setup:true});
function grow(a){
  const r=a.ramp;if(!r)return false;const t=Date.now()-r.at;
  const goal=Math.floor(t<FIVE?r.first*t/FIVE:r.first+(r.total-r.first)*Math.min(1,(t-FIVE)/(DAY-FIVE))),add=goal-r.given;
  if(add>0){a.followers+=add;r.given=goal}
  if(t>=DAY)delete a.ramp;a.mode=modeOf(a.followers);return add>0||t>=DAY;
}
async function account(id){
  let a=data.acc[id];
  if(!a){
    const isMe=id==='me',cur=isMe?SESSION_ID:id,cs=await sget(cur,'chatSettings')||{},conf=cur===SESSION_ID?settings:cs;
    a=data.acc[id]={id,name:(isMe?conf.myName:conf.partnerName)||(isMe?'我':'梦角'),handle:(isMe?'me_':'dream_')+Math.random().toString(36).slice(2,7),bio:'',banner:'',
      avatar:await sget(cur,isMe?'myAvatar':'partnerAvatar')||'',following:isMe||(data.acc.me&&data.acc.me.private)?[]:['me'],group:'',...freshMode()};
  }
  return a;
}
/* 删除 Twitto 帐号（不动聊天室）：连同推文、评论、关注关系一起清掉 */
async function removeAccount(id){
  const gone=[id];if(!data.acc[id].couple&&data.acc['couple:'+id])gone.push('couple:'+id);
  for(const x of gone){
    const a=data.acc[x];
    a.following.forEach(y=>{const b=data.acc[y];if(b)b.followers=Math.max(0,b.followers-1)});
    Object.values(data.acc).forEach(b=>b.following=b.following.filter(y=>y!==x));
    data.tweets=data.tweets.filter(t=>t.by!==x);
    data.tweets.forEach(t=>{const out=new Set(t.c.filter(c=>c.who===x).map(c=>c.id));let more=true;while(more){more=false;t.c.forEach(c=>{if(out.has(c.p)&&!out.has(c.id)){out.add(c.id);more=true}})}t.c=t.c.filter(c=>!out.has(c.id))});
    data.incoming=data.incoming.filter(y=>y!==x);data.notes=(data.notes||[]).filter(n=>n.who!==x);data.outbox=(data.outbox||[]).filter(o=>o.dream!==x);
    delete data.req[x];delete data.followAt[x];if(data.invite)delete data.invite[x];
    delete data.acc[x];if(!a.couple)data.removed=[...(data.removed||[]),x];
  }
  await save();
}
async function load(){
  if(window._dittoTwFrozen){data=data||await localforage.getItem(KEY());if(data)return}
  data=data||await localforage.getItem(KEY())||{acc:{},tweets:[],fans:[],lib:{...LIB}};
  /* 默认库扩充：把新句子并进已保存的库一次，保留自己写过的 */
  if((data.libV||0)<2){for(const k in LIB){const old=String(data.lib[k]||'').split('\n'),have=new Set(old.map(x=>x.trim()));data.lib[k]=old.concat(LIB[k].split('\n').filter(x=>!x||!have.has(x))).join('\n')}data.libV=2;await localforage.setItem(KEY(),data)}
  data.req=data.req||{};data.incoming=data.incoming||[];data.followAt=data.followAt||{};
  const before=Object.keys(data.acc).length+','+data.tweets.length;
  await account('me');for(const s of sessionList)if(!(data.removed||[]).includes(s.id))await account(s.id);
  for(const id in data.acc)if(id!=='me'&&!data.acc[id].couple&&!sessionList.some(s=>s.id===id)){delete data.acc[id];data.tweets=data.tweets.filter(t=>t.by!==id)}
  if(before!==Object.keys(data.acc).length+','+data.tweets.length)await save();
}
/* ── 路人 ── */
function newFan(){
  const L=k=>lines(data.lib[k]),handle=(pick(L('handle'))||'user')+'_'+int(100,9999);
  const f={id:'fan:'+handle,handle,name:(pick(L('pre'))||'')+(pick(L('suf'))||'路人')};data.fans.push(f);if(data.fans.length>200)data.fans.shift();return f;
}
const fan=()=>data.fans.length<30||Math.random()<.2?newFan():pick(data.fans);
const fanText=()=>['open','body','tail'].map(k=>{const a=String(data.lib[k]).split('\n');return pick(a).trim()}).join('')||'喜欢！';
/* ── 梦角字卡 ── */
/* 发推：分组（或沿用的自定义回复）之外，再加 Twitto 自己的前中后三段组合；两边都有时各半 */
async function cardOf(id,kind){
  const base=await baseCard(id,kind),p=(data.acc[id]||{}).parts||{};
  if(kind!=='post'||!lines(p.body).length||(base!=null&&Math.random()<.5))return base;
  return ['open','body','tail'].map(k=>k==='body'?pick(lines(p[k])):(pick(String(p[k]||'').split('\n'))||'').trim()).join('');
}
function partsPage(id){
  const a=data.acc[id],p=a.parts||{},back=()=>show(()=>edit(id));
  body.append(btn('tw-link','‹ 返回',back),el('small','tw-sign','一行一个，发推时三段随机组合。只用于 Twitto，不影响聊天室；中段留空则不启用。'));
  card('发推字卡（三段组合）','feather');
  const boxes=[['open','前段'],['body','中段'],['tail','后段']].map(([k,n])=>{const x=field(n,p[k]||'','area');x.rows=5;return[k,x]});
  body.append(primary('保存',async()=>{a.parts=Object.fromEntries(boxes.map(([k,x])=>[k,x.value]));await save();toast('已保存');back()}));
}
async function baseCard(id,kind){
  const own=((data.acc[id]||{}).groups||{})[kind||'reply']||[];
  if(own.length){const cards=own.filter(g=>!g.off).flatMap(g=>g.cards||[]);return cards.length?pick(cards):null}
  const a=data.acc[id]||{},src=a.bind&&sessionList.some(x=>x.id===a.bind)?a.bind:(a.dream||id);
  let pool=(src===SESSION_ID?customReplies:await sget(src,'customReplies'))||[];
  const groups=(src===SESSION_ID?window.customReplyGroups:await sget(src,'customReplyGroups'))||[];
  const chosen=groups.filter(x=>(a.bindGroups||[]).includes(x.name));let off=[];try{off=JSON.parse(localStorage.getItem('disabledReplyItems')||'[]')}catch(e){}
  groups.forEach(x=>{if(x.disabled)off=off.concat(x.items||[])});
  if(chosen.length)pool=chosen.flatMap(x=>x.items||[]);
  pool=pool.filter(t=>t&&!off.includes(t));return pool.length?pick(pool):'……';
}
/* ── 梦角机率、表情包 ── */
const RATES={post:['自动发推',50],comment:['评论推文',90],reply:['回复留言',80],sticker:['附带表情包',30],emoji:['附带 Emoji',30],flirt:['回复路人秀恩爱',30],share:['转发推文到你的 Milk',30],follow:['关注其他梦角',30]};
const rate=(id,k)=>{const r=(data.acc[id]||{}).rates||{};return r[k]??RATES[k][1]};
const hit=(id,k)=>Math.random()*100<rate(id,k);
const stickersOf=async id=>(id===SESSION_ID?stickerLibrary:await sget(id,'stickerLibrary'))||[];
async function extras(id,kind){
  const o={text:await cardOf(id,kind)},st=await stickersOf(id),em=(typeof customEmojis!=='undefined'&&customEmojis.length?customEmojis:['❄️','🎞️','🤍','🌙']);
  if(o.text==null)return{text:null};
  if(hit(id,'emoji'))o.text+=' '+pick(em);
  if(st.length&&hit(id,'sticker'))o.sticker=pick(st);
  return o;
}
function media(t){
  const d=el('div','tw-media'+((t.images||[]).length>1?' multi':''));
  (t.images||[]).forEach(src=>{const i=el('img');i.src=src;i.alt='推文图片';d.append(i)});
  if(t.video){d.classList.add('video');d.append(el('span','tw-play','▶'),el('span','tw-dur',t.video))}
  return d;
}
const sticker=src=>{const i=el('img','tw-sticker');i.src=src;i.alt='表情包';return i};
function extraNodes(o){const a=[];if(o.images&&o.images.length)a.push(media(o));if(o.sticker)a.push(sticker(o.sticker));return a}
/* ── 推文与留言 ── */
const stat=(followers,scale)=>{const v=Math.round((followers+20)*rnd(.6,1.8)*scale);return{v,l:Math.round(v*rnd(.08,.22)),r:Math.round(v*rnd(.02,.07))}};
async function post(by,text,author,more){
  const a=data.acc[by],now=Date.now(),t={id:now.toString(36)+int(0,999),by,author:author||by,text,at:now,...more,...stat(a.followers,1),c:[]};
  const dreams=(a.couple?[a.dream]:by==='me'?Object.values(data.acc).filter(x=>x.following.includes('me')).map(x=>x.id):[by]).filter(x=>x!=='me'&&data.acc[x]&&!data.acc[x].couple);
  const [lo,hi]=data.range||[10,30],n=int(lo,hi);
  const say=(id,who,p,at,extra)=>t.c.push({id,who,p,at,...extra,...stat(a.followers,.04)});
  let k=0,at=now;
  while(k<n){
    at+=rnd(2e4,3*HOUR/n*2);say(t.id+'c'+k,fan().id,'',at,{text:fanText()});let last=t.id+'c'+k,when=at;k++;
    if(Math.random()<.5)for(let len=int(1,5);len>0&&k<n;len--){when+=rnd(15e3,6e5);say(t.id+'c'+k,fan().id,last,when,{text:fanText()});last=t.id+'c'+k;k++}
  }
  const fans=t.c.slice();
  for(const d of dreams){
    if(d!==t.author&&hit(d,'comment'))say(t.id+d,d,'',now+rnd(8e3,9e4),await extras(d));
    const target=pick(fans);
    if(target&&hit(d,'flirt')){const when=target.at+rnd(5e3,9e4);say(t.id+d+'f',d,target.id,when,await extras(d));
      if(Math.random()<.6)say(t.id+d+'g',target.who,t.id+d+'f',when+rnd(2e4,3e5),{text:fanText()})}
  }
  /* 路人留言（含接话）不超过本条上限：从没有下文的最新路人留言删起 */
  const passers=()=>t.c.filter(c=>c.who.startsWith('fan:'));
  while(passers().length>n){const leaf=passers().filter(c=>!c.id.endsWith('g')&&!t.c.some(x=>x.p===c.id)).sort((x,y)=>y.at-x.at)[0]||passers().pop();t.c.splice(t.c.indexOf(leaf),1)}
  prune(t);
  queueShare(t);
  data.tweets.unshift(t);data.tweets.length=Math.min(data.tweets.length,150);await save();return t;
}
/* ── 关注者涨跌 ── */
function step(a,at){
  if(a.boost&&at>=a.boost)a.boost=0;
  a.mode=modeOf(a.followers);
  const star=a.mode==='star'||a.boost;
  if(!star&&Math.random()<.001){a.followers+=3344;a.boost=at+72*HOUR;return true}
  const pct=star?(Math.random()<.7?rnd(1,20):rnd(-10,0)):a.mode==='small'?rnd(-15,15):rnd(-2,2);
  a.followers=Math.max(0,Math.round(a.followers*(1+pct/100)));a.mode=modeOf(a.followers);return false;
}
const interval=a=>rnd(a.mode==='star'||a.boost?5:10,20)*HOUR;
async function tick(){
  if(busy||typeof SESSION_ID==='undefined'||!SESSION_ID)return;busy=true;
  try{
    await load();const now=Date.now();let changed=false;
    for(const a of Object.values(data.acc)){
      if(!a.setup){a.setup=true;if(!a.followers)a.ramp=newRamp();changed=true}
      if(a.ramp){grow(a);changed=true;continue}if(!a.nextAt){a.nextAt=now+interval(a);changed=true}
      let n=0;const times=[];while(a.nextAt<=now&&n++<60){times.push(a.nextAt);step(a,a.nextAt);a.nextAt+=interval(a);changed=true}
      if(a.id!=='me'&&!a.couple)for(const at of times.slice(-10)){if(!hit(a.id,'post'))continue;const x=await extras(a.id,'post');if(x.text!=null)await post(a.id,x.text,a.id,{sticker:x.sticker,at})}
    }
    if(changed)await save();
    await social();
  }catch(e){console.error(e)}finally{busy=false}
}
setInterval(tick,5000);
/* ── 画面 ── */
function avatar(x,size){
  const s=el('span','tw-av');s.style.width=s.style.height=size+'px';
  if(x.avatar){const i=el('img');i.src=x.avatar;i.alt='';s.append(i)}else{s.style.background=color(x.handle);s.append(el('i'))}
  return s;
}
const who=id=>data.acc[id]||data.fans.find(f=>f.id===id)||{name:'路人',handle:'guest'};
const ago=t=>{const m=Math.max(1,Math.round((Date.now()-t)/6e4));return m<60?m+'m':m<1440?Math.round(m/60)+'h':Math.round(m/1440)+'d'};
const grown=(n,at)=>Math.round(n*(1-Math.exp(-(Date.now()-at)/(2*HOUR))));
let root,body,replyTo=null;
function show(fn){host=null;view=fn;cur='';root.classList.remove('on-profile','on-home');body.replaceChildren();fn();body.scrollTop=0}
/* ── 关注与审批 ── */
const follows=(a,b)=>data.acc[a].following.includes(b);
function setFollow(a,b,on){
  if(follows(a,b)===on)return;
  if(b==='me'&&a!=='me'){data.notes=data.notes||[];data.notes.unshift({at:Date.now(),who:a,text:on?'关注了你':'取消关注了你'});data.notes.length=Math.min(data.notes.length,100)}const f=data.acc[a].following;
  if(on)f.push(b);else f.splice(f.indexOf(b),1);
  data.acc[b].followers=Math.max(0,data.acc[b].followers+(on?1:-1));
}
const locked=a=>a.private&&a.id!=='me'&&!a.couple&&!follows('me',a.id);
const delay=()=>Date.now()+rnd(5e3,3e5);
function toast(t){const n=el('div','ditto-toast',t);document.body.append(n);setTimeout(()=>n.remove(),3200)}
function followButton(a){
  const r=data.req[a.id],on=follows('me',a.id),wait=r&&r.status==='pending',blocked=r&&r.status==='expired'&&!follows(a.id,'me');
  const b=btn('ditto-btn',on?'正在关注（点按取消）':wait?'已申请，待通过':blocked?'申请逾期':a.private?'申请关注':'关注',async()=>{
    if(on){setFollow('me',a.id,false);delete data.req[a.id]}
    else if(a.private){data.req[a.id]={status:'pending',due:delay(),ok:Math.random()>=.01};toast('关注申请已发送，待通过')}
    else setFollow('me',a.id,true);
    await save();show(()=>profile(a.id))});
  b.disabled=!on&&!!(wait||blocked);return b;
}
/* ── 梦角之间的关注与取关（离线期间按周期补算） ── */
const WEEK=168*HOUR,SPAN=30*HOUR;
const dreamsList=()=>Object.values(data.acc).filter(a=>a.id!=='me'&&!a.couple);
function cycles(){
  let changed=false;const now=Date.now();
  for(const a of dreamsList()){
    if(!a.cyc){a.cyc={w:now+WEEK,wp:rnd(0,3),d:now+SPAN,dp:rnd(0,35),log:[]};changed=true}
    const c=a.cyc,note=(at,text)=>{c.log.unshift({at,text});c.log.length=Math.min(c.log.length,8);toast(a.name+' '+text)};
    for(let n=0;c.w<=now&&n<60;n++){
      if(follows(a.id,'me')&&Math.random()*100<c.wp){setFollow(a.id,'me',false);data.followAt[a.id]=now+rnd(24,168)*HOUR;note(c.w,'取消关注了你')}
      c.w+=WEEK;c.wp=rnd(0,3);changed=true;
    }
    for(let n=0;c.d<=now&&n<60;n++){
      const others=dreamsList().filter(x=>x.id!==a.id),on=others.filter(x=>follows(a.id,x.id)),off=others.filter(x=>!follows(a.id,x.id));
      if(on.length&&Math.random()*100<c.dp){const x=pick(on);setFollow(a.id,x.id,false);note(c.d,'取消关注了 '+x.name)}
      else if(off.length&&hit(a.id,'follow')){const x=pick(off);setFollow(a.id,x.id,true);note(c.d,'关注了 '+x.name)}
      c.d+=SPAN;c.dp=rnd(0,35);changed=true;
    }
  }
  return changed;
}
const left=t=>{const s=Math.max(0,Math.ceil((t-Date.now())/1000));return Math.floor(s/3600)+'时'+Math.floor(s%3600/60)+'分'+s%60+'秒'};
window.dittoTwStatus=async function(container,id){
  const box=el('div','rc-detail');container.append(box);await load();
  const draw=()=>{const a=data.acc[id];if(!a||!a.cyc){box.replaceChildren(el('strong','','Twitto'),el('small','tw-sign','资料准备中…'));return}
    const names=dreamsList().filter(x=>x.id!==id&&follows(id,x.id)).map(x=>x.name).join('、')||'无';
    box.replaceChildren(el('strong','','Twitto 关注动态'),...[
      '是否关注你：'+(follows(id,'me')?'正在关注':'未关注'),
      '关注中的梦角：'+names,
      '本周取关你的机率：'+a.cyc.wp.toFixed(1)+'%（'+left(a.cyc.w)+'后判定）',
      '本轮取关梦角的机率：'+a.cyc.dp.toFixed(1)+'%（'+left(a.cyc.d)+'后判定）',
      ...a.cyc.log.map(l=>new Date(l.at).toLocaleDateString('zh-CN')+' '+l.text)].map(t=>el('small','tw-sign',t)))};
  draw();const timer=setInterval(()=>{if(!box.isConnected)return clearInterval(timer);draw()},1000);
};
async function social(){
  let changed=cycles();if(shuffle())changed=true;if(await sendQueued())changed=true;const now=Date.now(),me=data.acc.me;
  for(const [id,r] of Object.entries(data.req)){
    if(r.status!=='pending'||now<r.due||!data.acc[id])continue;changed=true;
    if(r.ok){setFollow('me',id,true);delete data.req[id];toast(data.acc[id].name+' 通过了你的关注申请')}
    else{r.status='expired';toast(data.acc[id].name+'：申请逾期，对方关注你后才能再次申请')}
  }
  /* 还没关注用户的梦角：过一会儿来关注；用户为私人账号时改为发申请 */
  for(const a of Object.values(data.acc)){
    if(a.id==='me'||a.couple)continue;
    if(follows(a.id,'me')||data.incoming.includes(a.id)){delete data.followAt[a.id];continue}
    if(!data.followAt[a.id]){data.followAt[a.id]=delay();changed=true;continue}
    if(now<data.followAt[a.id])continue;delete data.followAt[a.id];changed=true;
    if(me.private){data.incoming.push(a.id);toast(a.name+' 申请关注你')}else{setFollow(a.id,'me',true);toast(a.name+' 关注了你')}
  }
  if(changed){await save();if(root&&root.isConnected&&cur&&!body.contains(document.activeElement?.closest('input,textarea'))){const id=cur,y=body.scrollTop;show(()=>profile(id));body.scrollTop=y}}
}
function inbox(){
  data.incoming.filter(id=>data.acc[id]).forEach(id=>{const row=el('div','ditto-row'),done=async ok=>{
      data.incoming=data.incoming.filter(x=>x!==id);
      if(ok)setFollow(id,'me',true);else data.followAt[id]=Date.now()+rnd(1,6)*HOUR;
      await save();show(()=>profile('me'))};
    row.append(avatar(data.acc[id],30),name(data.acc[id]),btn('ditto-btn','批准',()=>done(true)),btn('ditto-btn','拒绝',()=>done(false)));body.append(row)});
}
function name(x){const d=el('span'),known=x.id&&data.acc[x.id];d.append(el('b','',x.name),known?btn('tw-handle',' @'+x.handle,e=>{e.stopPropagation();show(()=>profile(x.id))}):el('small','',' @'+x.handle));return d}
function sheet(title){
  const o=el('div','tw-pop'),box=el('div','tw-pop-box');o.onclick=e=>{if(e.target===o)o.remove()};
  box.append(el('b','',title));o.append(box);root.append(o);return{box,close:()=>o.remove()};
}
function manage(t){
  const {box,close}=sheet('这条推文');
  const first=()=>{box.replaceChildren(el('b','','这条推文'),
    btn('tw-item','编辑',()=>{const area=el('textarea');area.value=t.text;area.rows=4;area.setAttribute('aria-label','编辑推文');
      box.replaceChildren(el('b','','编辑推文'),area,primary('保存',async()=>{const v=area.value.trim();if(!v&&!(t.images||[]).length&&!t.sticker)return;t.text=v;t.edited=true;await save();close();refresh()}),btn('tw-item','取消',close))}),
    btn('tw-item tw-danger','删除',()=>box.replaceChildren(el('b','','确定删除？删除后无法复原'),
      btn('tw-item tw-danger','确认删除',async()=>{data.tweets=data.tweets.filter(x=>x.id!==t.id);data.outbox=(data.outbox||[]).filter(x=>x.tweet!==t.id);await save();close();show(()=>profile(t.by))}),btn('tw-item','取消',first))),
    btn('tw-item','取消',close))};
  first();
}
function refresh(){const fn=view,y=body.scrollTop;show(fn);body.scrollTop=y}
function taps(node,t,single,menu){
  let timer=0;node.addEventListener('click',e=>{
    if(e.target.closest('button,input,textarea'))return;
    if(timer){clearTimeout(timer);timer=0;(menu||(()=>manage(t)))();return}
    timer=setTimeout(()=>{timer=0;if(single&&node.isConnected)single()},320);
  });
}
const quote=o=>{const a=who(o.who||o.author||o.by);return '【Twitto 分享】'+a.name+' @'+a.handle+'\n'+(o.text||'[图片／表情包]')};
async function deliver(sid,fromDream,text,image){
  const name=fromDream?(data.acc[sid]||{}).name||'梦角':'user';
  const m={id:Date.now()+Math.random(),sender:name,text,image,timestamp:new Date(),status:fromDream?'received':'sent',favorited:false,note:null,replyTo:null,type:'normal'};
  if(sid===SESSION_ID)return addMessage(m);
  const list=await sget(sid,'chatMessages')||[];list.push(m);await localforage.setItem(APP_PREFIX+sid+'_chatMessages',list);
}
function share(o){
  const {box,close}=sheet('分享到 Milk'),boxes=[];
  sessionList.forEach(s=>{const l=el('label','tw-check'),c=el('input');c.type='checkbox';c.value=s.id;l.append(el('span','',(data.acc[s.id]||{}).name||s.name),c);box.append(l);boxes.push(c)});
  box.append(primary('发送',async()=>{
    const ids=boxes.filter(c=>c.checked).map(c=>c.value);if(!ids.length)return;
    // 分享评论时只带上原推文和被点的这一条
    const root_=o.c?null:data.tweets.find(t=>t.c.some(c=>c.id===o.id));
    const text=root_?quote(root_)+'\n↳ '+who(o.who).name+'：'+o.text:quote(o);
    close();for(const id of ids)await deliver(id,false,text,o.sticker||(o.images||[])[0]||(root_&&((root_.images||[])[0]||root_.sticker)));toast('已发送到 '+ids.length+' 个聊天室');
  }),btn('tw-item','取消',close));
}
/* 梦角按机率把推文转发给你；机率每 2 小时随机变动 2–8 项 */
function queueShare(t){
  const ids=t.by==='me'?Object.values(data.acc).filter(a=>a.following.includes('me')&&!a.couple&&a.id!=='me').map(a=>a.id):data.acc[t.by]&&!data.acc[t.by].couple?[t.by]:[];
  ids.forEach(id=>{if(hit(id,'share'))(data.outbox=data.outbox||[]).push({dream:id,tweet:t.id,at:Date.now()+rnd(1e4,18e4)})});
}
async function sendQueued(){
  const due=(data.outbox||[]).filter(x=>x.at<=Date.now());if(!due.length)return false;
  data.outbox=data.outbox.filter(x=>x.at>Date.now());
  for(const x of due){const t=data.tweets.find(y=>y.id===x.tweet);if(t&&data.acc[x.dream]&&sessionList.some(s=>s.id===x.dream))await deliver(x.dream,true,quote(t),(t.images||[])[0]||t.sticker)}
  return true;
}
const TWO=2*HOUR;
function shuffle(){
  let changed=false;const now=Date.now();
  for(const a of Object.values(data.acc)){
    if(a.id==='me'||a.couple||(a.shuffleAt&&now<a.shuffleAt))continue;
    if(a.shuffleAt){a.rates={...a.rates};Object.keys(RATES).sort(()=>Math.random()-.5).slice(0,int(2,8)).forEach(k=>a.rates[k]=int(0,100))}
    a.shuffleAt=now+TWO;changed=true;
  }
  return changed;
}
/* 没抽到字卡的梦角回复不显示；它底下的回复接到上一层 */
function dropComment(t,c){t.c.forEach(x=>{if(x.p===c.id)x.p=c.p});const i=t.c.indexOf(c);if(i>=0)t.c.splice(i,1)}
function prune(t){t.c.filter(c=>c.text==null).forEach(c=>dropComment(t,c))}
function manageComment(t,c){
  const {box,close}=sheet('这条回复'),dream=c.who!=='me'&&!!data.acc[c.who];
  const first=()=>{box.replaceChildren(el('b','','这条回复'));
    if(dream)box.append(btn('tw-item','编辑',()=>{const area=el('textarea');area.value=c.text;area.rows=3;area.setAttribute('aria-label','编辑回复');
      box.replaceChildren(el('b','','编辑回复'),area,primary('保存',async()=>{if(!area.value.trim())return;c.text=area.value.trim();await save();close();refresh()}),btn('tw-item','取消',close))}));
    box.append(btn('tw-item tw-danger','删除',()=>box.replaceChildren(el('b','','确定删除这条回复？无法复原'),btn('tw-item tw-danger','确认删除',async()=>{dropComment(t,c);await save();close();refresh()}),btn('tw-item','取消',first))),btn('tw-item','取消',close))};
  first();
}
/* ── 发推／回复字卡分组 ── */
function groupsPage(id,kind){
  const a=data.acc[id];a.groups=a.groups||{};const list=a.groups[kind]=a.groups[kind]||[];
  const again=()=>show(()=>groupsPage(id,kind)),keep=async()=>{await save();again()};
  body.append(btn('tw-link','‹ 返回',()=>show(()=>edit(id))),el('b','tw-name',(kind==='post'?'发推':'回复')+'字卡分组'),
    el('small','tw-sign',list.length?'只使用生效中的分组；全部屏蔽时这一项不会发出内容。':'还没有分组，目前沿用自定义回复字卡。这里的改动不会影响聊天室。'));
  list.forEach((g,i)=>{const row=el('div','tw-group'+(g.off?' off':'')),dot=el('i','tw-dot'),act=(label,icon,fn,cls)=>{const b=btn('tw-gbtn '+(cls||''),'',fn);b.setAttribute('aria-label',label);b.title=label;b.append(ico(icon));return b};
    dot.style.background=g.color;
    row.append(dot,el('b','',g.name),el('small','',g.cards.length+' 条'),
      act(g.off?'启用':'屏蔽',g.off?'eye-slash':'eye',()=>{g.off=!g.off;keep()}),act('编辑','pen',()=>show(()=>groupEdit(id,kind,g))),
      act('删除','trash-can',()=>{if(confirm('删除分组「'+g.name+'」？')){list.splice(i,1);keep()}},'tw-danger'));body.append(row)});
  body.append(btn('tw-newgroup','＋ 新建分组',()=>show(()=>groupEdit(id,kind,null))));
}
async function groupEdit(id,kind,g){
  const a=data.acc[id],list=a.groups[kind],back=()=>show(()=>groupsPage(id,kind));
  body.append(btn('tw-link','‹ 取消',back));card(g?'编辑分组':'新建分组','folder');
  const nm=field('分组名称',g?g.name:''),color=field('颜色','','color');color.value=g?g.color:'#ab988c';
  const area=field('字卡（一行一条）',g?g.cards.join('\n'):'','area');area.rows=8;
  const mine=(id===SESSION_ID?customReplies:await sget(id,'customReplies'))||[];
  const theirs=(id===SESSION_ID?window.customReplyGroups:await sget(id,'customReplyGroups'))||[];
  const add=items=>{area.value=[...new Set([...lines(area.value),...items.filter(Boolean)])].join('\n')};
  card('从自定义回复复制','copy');
  body.append(btn('ditto-btn','全部字卡（'+mine.length+'）',()=>add(mine)));theirs.forEach(x=>body.append(btn('ditto-btn',x.name,()=>add(x.items||[]))));
  body.append(primary('保存',async()=>{if(!nm.value.trim())return toast('请填写分组名称');const v={name:nm.value.trim(),color:color.value,cards:lines(area.value),off:g?g.off:false};
    if(g)Object.assign(g,v);else list.push(v);await save();back()}));
}
/* ── 首页时间线与底部导航 ── */
function nav(active){
  const n=el('div','tw-nav');[['home','house','首页',()=>show(timeline)],['me','user','主页',()=>show(()=>profile('me'))],['bell','bell','通知',()=>show(notify_)]].forEach(([k,i,label,fn])=>{const b=btn(k===active?'on':'','',fn);b.setAttribute('aria-label',label);if(k===active)b.setAttribute('aria-current','page');b.append(ico(i));n.append(b)});return n;
}
function timeline(){
  root.classList.add('on-home');const me=data.acc.me;
  const feed_=data.tweets.filter(t=>{const a=data.acc[t.by];return a&&(t.by==='me'||a.couple||me.following.includes(t.by))&&!locked(a)}).sort((x,y)=>y.at-x.at);
  body.append(el('b','tw-name','首页'));feed_.forEach(t=>body.append(row(t)));
  if(!feed_.length)body.append(el('p','tw-empty','还没有推文。先去关注梦角，或发第一条吧。'));
  body.append(nav('home'),Object.assign(round('发推','feather',()=>show(()=>compose('me'))),{className:'tw-round tw-fab'}));
}
function stats(o,onReply,count){
  const d=el('div','tw-st'),c=count!=null?count:o.c?o.c.filter(x=>x.at<=Date.now()).length:o.n||0;
  const act=(label,icon,value,fn)=>{const x=el(fn?'button':'span','tw-act'),em=el('em'),i=el('i');if(fn)x.type='button';x.title=label;
    const paint=()=>{const on=label==='喜欢'?o.liked:label==='转发'&&o.reposted;i.className=(label==='回复'||label==='喜欢'&&!on?'far':'fas')+' fa-'+icon;em.textContent=wan(value());x.classList.toggle('on',!!on);x.setAttribute('aria-label',label+' '+em.textContent);if(label!=='回复'&&fn)x.setAttribute('aria-pressed',!!on)};
    x.append(i,em);paint();if(fn)x.onclick=async e=>{e.stopPropagation();await fn();paint()};d.append(x)};
  act('回复','comment',()=>c,onReply);
  act('转发','retweet',()=>grown(o.r,o.at)+(o.reposted?1:0),async()=>{o.reposted=!o.reposted;await save()});
  act('喜欢','heart',()=>grown(o.l,o.at)+(o.liked?1:0),async()=>{o.liked=!o.liked;await save()});
  act('查看','chart-simple',()=>grown(o.v,o.at));
  const sh=btn('tw-act','',e=>{e.stopPropagation();share(o)});sh.append(ico('arrow-up-from-bracket'));sh.setAttribute('aria-label','分享');d.append(sh);return d}
function row(t){const a=who(t.by),b=el('div','tw-post'),m=el('div'),go=()=>show(()=>tweet(t.open||t.id));b.tabIndex=0;b.setAttribute('role','button');const real=t.ref?null:data.tweets.find(x=>x.id===t.id);if(real)taps(b,real,go);else if(t.ref){const src=data.tweets.find(x=>x.id===t.open);taps(b,null,go,()=>manageComment(src,t.ref))}else b.onclick=go;b.onkeydown=e=>{if(e.key==='Enter'&&e.target===b)go()};m.append(name(a),el('small','',' · '+ago(t.at)));
  if(t.author!==t.by)m.append(el('small','tw-sign','— '+who(t.author).name));m.append(el('p','',t.text),...extraNodes(t),stats(t.ref||t,()=>{go();body.querySelector('.tw-reply input')?.focus()},t.ref?t.n:null));b.append(avatar(a,40),m);return b}
function notices(){
  const list=(data.notes||[]).filter(n=>data.acc[n.who]).map(n=>({...n}));
  data.tweets.forEach(t=>t.c.forEach(c=>{
    if(c.who==='me'||!data.acc[c.who]||c.at>Date.now())return;
    const up=t.c.find(x=>x.id===c.p),mine=up&&up.who==='me';
    if(t.by==='me'||mine)list.push({at:c.at,who:c.who,text:(mine?'回复了你的留言：':'回复了你的帖文：')+c.text,tweet:t.id});
  }));
  data.incoming.filter(id=>data.acc[id]).forEach(id=>list.push({at:Date.now(),who:id,text:'申请关注你（到你的主页批准）'}));
  return list.sort((a,b)=>b.at-a.at).slice(0,100);
}
const unread=()=>notices().filter(n=>n.at>(data.seen||0)).length;
function notify_(){const title=el('b','tw-name');title.append(ico('bell'),' 通知');
  const seen=data.seen||0,list=notices();data.seen=Date.now();save();
  body.append(btn('tw-link','‹ 返回',()=>show(()=>profile('me'))),title);
  if(!list.length)body.append(el('p','tw-empty','还没有通知'));
  list.forEach(n=>{const x=data.acc[n.who],b=btn('tw-post'+(n.at>seen?' tw-new':''),'',()=>show(()=>n.tweet?tweet(n.tweet):profile(n.who))),m=el('div');
    m.append(el('b','',x.name),el('small','',' · '+ago(n.at)),el('p','',n.text));b.append(avatar(x,36),m);body.append(b)});
}
function tabs(active){const n=el('div','tw-tabs');
  Object.values(data.acc).sort((a,b)=>(b.id==='me')-(a.id==='me')).forEach(a=>n.append(btn(a.id===active?'on':'',a.id==='me'?'我':a.couple?'♡ '+a.name:a.name,()=>show(()=>profile(a.id)))));return n}
const ico=(n,far)=>el('i',(far?'far':'fas')+' fa-'+n);
function round(label,icon,fn){const b=btn('tw-round','',fn);b.setAttribute('aria-label',label);b.append(ico(icon));return b}
let feed='posts';
function profile(id){
  const a=data.acc[id];if(!a)return profile('me');cur=id;root.classList.add('on-profile');
  const own=id==='me'||a.couple,known=a.following.filter(x=>data.acc[x]),mine=data.tweets.filter(t=>t.by===id);
  const bn=el('div','tw-banner');if(a.banner)bn.style.backgroundImage=`url("${a.banner}")`;
  const menu=el('div','tw-menu'),sheet=el('div','tw-sheet');menu.hidden=true;menu.append(sheet);menu.onclick=e=>{if(e.target===menu)menu.hidden=true};
  const item=(t,fn,icon,desc)=>{const b=btn('tw-item','',fn),i=el('span','tw-ic'),m=el('span','tw-mid');i.append(ico(icon));m.append(el('b','',t),el('small','',desc));b.append(i,m,ico('chevron-right'));sheet.append(b)};
  item('路人字卡库',()=>show(config),'address-card','昵称、帐号与留言组合');
  if(!own){
    const pair=data.acc['couple:'+id];
    item(pair?'前往情侣号':data.invite&&data.invite[id]?'情侣号邀请已发送':'邀请开情侣号',async()=>{if(pair)return show(()=>profile(pair.id));data.invite={...data.invite,[id]:Date.now()+rnd(6e3,12e4)};await save();show(()=>profile(id))},'heart','两人一起经营的帐号');
    item('让梦角发一条',async()=>{const x=await extras(id,'post');if(x.text==null)return toast('没有生效中的发推字卡');await post(id,x.text,id,{sticker:x.sticker});show(()=>profile(id))},'feather','从梦角的字卡里抽一条');
    item('发文机率与关注动态',()=>show(()=>rates(id)),'sliders','评论、回复、附图与取关');
    item('编辑梦角的资料',()=>show(()=>edit(id)),'user-pen','头像、名称与字卡分组');
    if(follows(id,'me'))item('移除这位关注者',async()=>{setFollow(id,'me',false);data.followAt[id]=Date.now()+rnd(1,6)*HOUR;await save();show(()=>profile(id))},'user-minus','梦角之后可能再来关注');
  }
  if(a.couple)item('让梦角发一条',async()=>{const x=await extras(a.dream,'post');if(x.text==null)return toast('没有生效中的发推字卡');await post(id,x.text,a.dream,{sticker:x.sticker});show(()=>profile(id))},'feather','从梦角的字卡里抽一条');
  const bell=round('通知','bell',()=>show(notify_)),count=unread();if(count)bell.append(el('span','tw-badge',count>99?'99+':count));
  const right=el('span','tw-right');
  bn.append(round('返回主屏','arrow-left',()=>root.remove()),right);right.append(bell,round('更多','ellipsis',()=>menu.hidden=!menu.hidden));
  const head=el('div','tw-head');head.append(avatar(a,76),own?btn('tw-pill','编辑',()=>show(()=>edit(id))):followButton(a));
  head.lastChild.classList.add('tw-pill');
  const nums=el('div','tw-nums'),list=el('div','tw-follow');list.hidden=true;
  const f1=btn('tw-link','',()=>list.hidden=!list.hidden);f1.append(el('b','',known.length),el('small','',' 正在关注'));
  const f2=el('span');f2.append(el('b','',wan(a.followers)),el('small','',' 关注者'));
  const shown=modeOf(a.followers);const live=setInterval(()=>{if(!f2.isConnected)return clearInterval(live);grow(data.acc[id]);f2.firstChild.textContent=wan(data.acc[id].followers);if(modeOf(data.acc[id].followers)!==shown)show(()=>profile(id))},1000);nums.append(f1,f2);
  known.forEach(x=>{const f=data.acc[x],b=btn('tw-post','',()=>show(()=>profile(x)));b.append(avatar(f,32),name(f));list.append(b)});
  const title=el('div','tw-title');title.append(el('b','tw-name',a.name));if(a.private)title.append(ico('lock'));
  const tags=[a.couple?'在一起第 '+(Math.floor((Date.now()-a.since)/864e5)+1)+' 天':'',a.boost?'爆红中':MODE[modeOf(a.followers)],!own&&follows(id,'me')?'关注了你':''].filter(Boolean).join(' · ');
  const bar=el('div','tw-bar'),out=el('div');
  const draw=()=>{
    out.replaceChildren();[...bar.children].forEach(b=>b.classList.toggle('on',b.dataset.k===feed));
    if(locked(a))return out.append(el('p','tw-empty','这些推文受保护，关注通过后才能查看。'));
    if(feed==='replies')data.tweets.filter(t=>!locked(data.acc[t.by])).forEach(t=>t.c.filter(c=>c.who===id&&c.at<=Date.now()).forEach(c=>out.append(row({...t,by:id,author:id,text:c.text,sticker:c.sticker,images:[],at:c.at,c:[],v:c.v,l:c.l,r:c.r,open:t.id,ref:c,n:t.c.filter(x=>x.p===c.id&&x.at<=Date.now()).length}))));
    else (feed==='likes'?(id==='me'?data.tweets.filter(t=>t.liked):[]):feed==='media'?mine.filter(t=>t.images&&t.images.length):mine).forEach(t=>out.append(row(t)));
    if(!out.childNodes.length)out.append(el('p','tw-empty','这里还没有内容'));
  };
  [['posts','推文'],['replies','回复'],['media','媒体'],['likes','喜欢']].forEach(([k,t])=>{const b=btn('',t,()=>{feed=k;draw()});b.dataset.k=k;bar.append(b)});
  body.append(bn,menu,head,title,el('small','','@'+a.handle),el('p','',a.bio));
  if(tags)body.append(el('small','tw-sign',tags));
  body.append(nums,list);if(id==='me')inbox();body.append(tabs(id),bar,out);draw();
  body.append(nav(id==='me'?'me':''));
  if(own)body.append(Object.assign(round('发推','feather',()=>show(()=>compose(id))),{className:'tw-round tw-fab'}));
}
function compose(id){
  const a=data.acc[id],box=el('textarea');box.placeholder='有什么新鲜事？';box.rows=4;box.setAttribute('aria-label','推文内容');
  const sheet=el('div','tw-card tw-compose');sheet.append(avatar(a,40),box);
  body.append(btn('tw-link','‹ 取消',()=>show(()=>profile(id))),sheet);composer(id,a,box);
}
function composer(id,a,box){
  const more={images:[]},preview=el('div'),draw=()=>preview.replaceChildren(...extraNodes({...more,video:video.checked?dur.value:''}));
  const pickImg=el('label','tw-tool');pickImg.append(ico('image'),el('span','','图片'));const file=el('input');file.type='file';file.accept='image/*';file.multiple=true;file.hidden=true;pickImg.append(file);
  const video=el('input'),dur=el('input'),line=el('label','tw-check tw-card');video.type='checkbox';dur.value='0:15';dur.setAttribute('aria-label','视频时长');line.append(video,el('span','','显示为视频，时长'),dur);
  video.onchange=dur.oninput=draw;
  file.onchange=()=>{[...file.files].slice(0,4-more.images.length).forEach(f=>{const img=new Image();img.onload=()=>{const z=Math.min(1,1000/Math.max(img.width,img.height)),c=el('canvas');c.width=img.width*z;c.height=img.height*z;c.getContext('2d').drawImage(img,0,0,c.width,c.height);URL.revokeObjectURL(img.src);more.images.push(c.toDataURL('image/jpeg',.8));draw()};img.src=URL.createObjectURL(f)});file.value=''};
  const tray=el('div','tw-tray');tray.hidden=true;
  const st=btn('tw-tool','',async()=>{tray.hidden=!tray.hidden;if(tray.childNodes.length)return;
    const all=[...(typeof myStickerLibrary!=='undefined'?myStickerLibrary:[]),...await stickersOf(SESSION_ID)];
    if(!all.length)tray.append(el('small','','聊天室里还没有表情包'));
    all.forEach(src=>{const b=btn('tw-link','',()=>{more.sticker=src;tray.hidden=true;draw()});b.append(sticker(src));tray.append(b)})});
  st.append(ico('face-smile'),el('span','','表情包'));
  const clear=btn('tw-tool','',()=>{more.images=[];delete more.sticker;video.checked=false;draw()});
  const tools=el('div','tw-tools');clear.append(ico('trash-can'),el('span','','清除'));tools.append(pickImg,st,clear);
  body.append(preview,tools,tray,line,primary('发推',async()=>{
    const text=box.value.trim();if(!text&&!more.images.length&&!more.sticker)return;
    const t=await post(id,text,a.couple?'me':id,{...more,video:video.checked&&more.images.length?dur.value.trim()||'0:15':''});show(()=>tweet(t.id))}));
}
function rates(id){
  const a=data.acc[id],locked=!window._rcTwLocked||window._rcTwLocked(id);
  body.append(btn('tw-link','‹ 返回',()=>show(()=>profile(id))),el('b','tw-name',a.name+' · 发文机率'),
    el('small','tw-sign',locked?'反向模式下由系统锁定；只有作弊钥匙生效时才能调整。':'一般模式，可自由调整（0–100%）。'));
  card('互动机率','sliders');const boxes=Object.entries(RATES).map(([k,[label]])=>{const i=field(label+'机率',rate(id,k),'range');i.min=0;i.max=100;i.value=rate(id,k);i.disabled=locked;const v=el('output','',i.value+'%');i.before(v);i.oninput=()=>v.textContent=i.value+'%';return[k,i]});
  body.append(el('small','tw-sign','系统每 2 小时随机改动其中 2–8 项'+(data.acc[id].shuffleAt?'；下次约 '+new Date(data.acc[id].shuffleAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'}):'')+'。'));
  window.dittoTwStatus(body,id);
  if(!locked)body.append(primary('保存',async()=>{if(window._rcTwLocked(id))return show(()=>rates(id));
    a.rates=Object.fromEntries(boxes.map(([k,i])=>[k,Math.min(100,Math.max(0,+i.value||0))]));await save();show(()=>profile(id))}));
}
function tweet(id){
  const t=data.tweets.find(x=>x.id===id);if(!t)return profile('me');if(locked(data.acc[t.by]))return profile(t.by);
  const a=who(t.by),d=new Date(t.at),top=el('div','tw-post');top.append(avatar(a,44),name(a));
  const meta=el('small','',d.toLocaleString('zh-CN',{dateStyle:'long',timeStyle:'short'})+' · '+wan(grown(t.v,t.at))+' 次查看');
  body.append(btn('tw-link','‹ 主页',()=>show(()=>profile(t.by))),top,(()=>{const x=el('p','tw-main',t.text+(t.edited?'（已编辑）':''));taps(x,t);taps(top,t);return x})(),...extraNodes(t),meta,stats(t,()=>{replyTo=null;input.placeholder='发表回复';input.focus()}));
  const seen=t.c.filter(c=>c.at<=Date.now());
  const draw=(parent,depth)=>seen.filter(c=>c.p===parent).sort((x,y)=>x.at-y.at).forEach(c=>{
    const w=who(c.who),n=el('div','tw-post'),m=el('div'),up=seen.find(x=>x.id===parent),kids=seen.filter(x=>x.p===c.id);
    if(kids.length)n.classList.add('tw-chain');if(depth>1)n.style.paddingLeft=Math.min(depth-1,2)*16+'px';
    m.append(name(w),el('small','',' · '+ago(c.at)),el('small','tw-sign','回复 @'+who(up?up.who:t.by).handle),el('p','',c.text),...extraNodes(c),
      stats(c,()=>{replyTo=c.id;input.placeholder='回复 @'+w.handle;input.focus()},kids.length));
    n.append(avatar(w,34),m);body.append(n);taps(n,null,null,()=>manageComment(t,c));draw(c.id,depth+1)});
  draw('',0);
  const input=el('input');input.placeholder='发表回复';input.setAttribute('aria-label','回复内容');replyTo=null;
  const replyBar=el('div','tw-reply');body.append(replyBar);replyBar.append(input,btn('tw-primary','回复',async()=>{
    const text=input.value.trim();if(!text)return;const now=Date.now(),c={id:t.id+'m'+now,who:'me',text,at:now,p:replyTo||'',...stat(data.acc.me.followers,.05)};
    const target=t.c.find(x=>x.id===replyTo),d2=data.acc[target&&data.acc[target.who]?target.who:t.author];t.c.push(c);
    if(d2&&d2.id!=='me'&&!d2.couple&&hit(d2.id,'reply'))t.c.push({id:c.id+'r',who:d2.id,...await extras(d2.id),at:now+rnd(5e3,4e4),p:c.id,...stat(d2.followers,.05)});
    prune(t);
    await save();show(()=>tweet(id))}));
}
let host=null;
function card(title,icon){const c=el('section','tw-card'),h=el('h4');h.append(ico(icon),el('span','',title));c.append(h);body.append(c);return host=c}
const primary=(t,fn)=>btn('tw-primary',t,fn);
function seg(select){const g=el('div','tw-seg'),draw=()=>[...g.children].forEach((b,i)=>{const on=select.options[i].value===select.value;b.classList.toggle('on',on);b.setAttribute('aria-pressed',on)});
  [...select.options].forEach(o=>g.append(btn('',o.text,()=>{select.value=o.value;draw()})));select.hidden=true;select.after(g);draw()}
function field(label,value,type){const l=el('label','tw-field'),i=el(type==='area'?'textarea':type==='select'?'select':'input');l.append(el('span','',label));
  if(type&&type!=='area'&&type!=='select')i.type=type;if(type!=='file'&&type!=='select')i.value=value;l.append(i);(host&&host.isConnected?host:body).append(l);
  if(type==='file'){i.hidden=true;const pill=el('span','tw-pick'),n=el('b','','选择图片');pill.append(ico('image'),n);l.append(pill);i.addEventListener('change',()=>{if(i.files[0])n.textContent='已选择，保存后生效'})}
  return i}
function image(input,max,done){input.accept='image/*';input.onchange=()=>{const f=input.files[0];if(!f)return;const img=new Image();img.onload=()=>{const z=Math.min(1,max/Math.max(img.width,img.height)),c=el('canvas');c.width=img.width*z;c.height=img.height*z;c.getContext('2d').drawImage(img,0,0,c.width,c.height);URL.revokeObjectURL(img.src);done(c.toDataURL('image/jpeg',.82))};img.src=URL.createObjectURL(f)}}
async function edit(id){
  let bindSel=null,bindList=null;
  const a=data.acc[id],draft={};body.append(btn('tw-link','‹ 取消',()=>show(()=>profile(id))));
  card('形象','image');image(field('背景图','','file'),1200,v=>draft.banner=v);image(field('头像','','file'),400,v=>draft.avatar=v);
  card('基本资料','user');const nm=field('名称',a.name),hd=field('帐号 ID',a.handle),bio=field('简介',a.bio,'area'),sec=card('热度与隐私','fire');
  const num=field('关注者人数',a.followers,'number');num.defaultValue=String(a.followers);
  num.after(el('small','tw-sign','当前：'+MODE[modeOf(a.followers)]+'（按人数自动判定）'));
  let group,checks=[];
  if(id!=='me'&&!a.couple){
    card('绑定梦角与字卡','link');bindSel=field('绑定哪位梦角','','select');sessionList.forEach(x=>bindSel.add(new Option((data.acc[x.id]||{}).name||x.name,x.id)));
    bindSel.value=a.bind&&sessionList.some(x=>x.id===a.bind)?a.bind:id;
    bindList=el('div','tw-bind');host.append(bindList);
    const fill=async()=>{const sid=bindSel.value,gs=(sid===SESSION_ID?window.customReplyGroups:await sget(sid,'customReplyGroups'))||[];
      if(sid!==bindSel.value)return;bindList.replaceChildren(el('small','tw-sign',gs.length?'选择要用的字卡分组（可多选，不选＝全部字卡）':'这位梦角还没有字卡分组，将使用全部字卡'));
      gs.forEach(x=>{const l=el('label','tw-check'),c=el('input');c.type='checkbox';c.value=x.name;c.checked=(a.bindGroups||[]).includes(x.name);l.append(el('span','',x.name),c);bindList.append(l)})};
    bindSel.onchange=fill;await fill();
    card('梦角字卡','layer-group');host.append(btn('ditto-btn','发推字卡库（前中后三段）›',()=>show(()=>partsPage(id))));[['post','发推字卡分组'],['reply','回复字卡分组']].forEach(([k,label])=>host.append(btn('ditto-btn',label+' ›',()=>show(()=>groupsPage(id,k)))));
  }
  if(id!=='me')card('正在关注名单','user-group');
  const priv={value:a.private?'1':''};
  { const w=el('div','tw-field'),g=el('div','tw-seg'),draw=()=>[...g.children].forEach(b=>{const on=b.dataset.v===priv.value;b.classList.toggle('on',on);b.setAttribute('aria-pressed',on)});
    [['','公开账号'],['1','私人账号']].forEach(([v,t])=>{const b=btn('',t,()=>{priv.value=v;draw()});b.dataset.v=v;g.append(b)});
    w.append(el('span','','账号可见性'),g);(host&&host.isConnected?host:body).append(w);draw() }
  if(id==='me')body.lastChild.after(el('small','tw-sign','关注或取消关注请到对方主页操作。'));
  else Object.values(data.acc).filter(x=>x.id!==id).forEach(x=>{const l=el('label','tw-check'),c=el('input');c.type='checkbox';c.value=x.id;c.checked=a.following.includes(x.id);l.append(el('span','',x.name+' @'+x.handle),c);host.append(l);checks.push(c)});
  body.append(primary('保存',async()=>{
    const f=Math.max(0,Math.round(+num.value||0)),changed=num.value!==num.defaultValue;
    const h=hd.value.trim().replace(/^@/,'')||a.handle;
    Object.assign(a,draft,{name:nm.value.trim()||a.name,handle:h,bio:bio.value,private:!!priv.value,setup:true});
    delete a.group;
    if(bindSel){a.bind=bindSel.value;a.bindGroups=[...bindList.querySelectorAll('input:checked')].map(c=>c.value)}
    checks.forEach(c=>setFollow(id,c.value,c.checked));
    if(changed){a.followers=f;delete a.ramp;a.mode=modeOf(f);a.boost=0;a.nextAt=Date.now()+interval(a)}
    await save();show(()=>profile(id))}));
  if(id!=='me'){
    const what=a.couple?'情侣帐号':'梦角帐号';
    body.append(btn('ditto-btn tw-danger','删除这个'+what,async()=>{
      if(!confirm('删除「'+a.name+'」的 Twitto '+what+'？推文与评论会一起删除，无法复原。聊天室和聊天记录不受影响。'))return;
      await removeAccount(id);show(()=>profile('me'))}));
  }
}

function config(){
  body.append(btn('tw-link','‹ 返回',()=>show(()=>profile('me'))),el('small','tw-sign','路人字卡库：一行一个，会随机组合'));
  const names={pre:'昵称前半',suf:'昵称后半',handle:'帐号 ID 词根（英文）',open:'留言开头',body:'留言内容',tail:'留言结尾'};
  card('Twitto 单独备份','cloud-arrow-up');body.append(primary('导出 Twitto 备份',exportTwitter));
  const pickFile=field('导入 Twitto 备份（会覆盖现有 Twitto 资料）','','file');const pickText=pickFile.parentNode.querySelector('.tw-pick b');if(pickText)pickText.textContent='选择备份文件';pickFile.accept='.json,application/json';pickFile.onchange=()=>{const f=pickFile.files[0];pickFile.value='';if(pickText)pickText.textContent='选择备份文件';if(f)importTwitter(f)};
  const back=sessionList.filter(x=>(data.removed||[]).includes(x.id));
  if(back.length){card('重新开通梦角帐号','user-plus');back.forEach(x=>body.append(btn('ditto-btn','开通「'+x.name+'」',async()=>{data.removed=data.removed.filter(y=>y!==x.id);await account(x.id);await save();show(()=>profile(x.id))})))}
  card('每条推文的路人回复上限','comments');const range=data.range||[10,30],limits=['最少','最多'].map((t,i)=>{const x=field(t,range[i],'range');x.min=0;x.max=60;x.value=range[i];const v=el('output','',x.value+' 条');x.before(v);x.oninput=()=>v.textContent=x.value+' 条';return x});
  card('路人字卡库','address-card');const boxes=Object.entries(names).map(([k,n])=>[k,field(n,data.lib[k],'area')]);
  body.append(primary('保存',async()=>{boxes.forEach(([k,i])=>data.lib[k]=i.value);data.range=limits.map(x=>+x.value).sort((a,b)=>a-b);await save();show(()=>profile('me'))}));
}
/* 邀请通过、新留言刷新 */
setInterval(async()=>{
  if(!data)return;
  for(const [id,due] of Object.entries(data.invite||{})){
    if(Date.now()<due||!data.acc[id])continue;delete data.invite[id];const d=data.acc[id];
    data.acc['couple:'+id]={...d,id:'couple:'+id,couple:true,dream:id,since:Date.now(),name:data.acc.me.name+' & '+d.name,handle:'us_'+d.handle,bio:'',banner:'',following:['me',id],setup:true,...freshMode()};
    await save();
  }
},3000);
function boot(){
  const o=el('div','tw-boot'),win=el('div','tw-win'),line=el('div','tw-type'),text=el('span'),hint=el('small','','> connecting_'),bar=el('div','tw-load'),fill=el('i');
  const ms=int(3200,4600),word='Twitto',still=matchMedia('(prefers-reduced-motion:reduce)').matches;
  line.append(el('span','','>'),text,el('i','tw-caret'));bar.append(fill);win.append(el('span','tw-win-bar','♡ twitto.exe　_ □ ×'),line,bar,hint);
  o.append(el('span','tw-rec','● REC　SP'),win,btn('tw-skip','跳过 ▶▶',()=>o.remove()));document.body.append(o);
  const start=Date.now(),timer=setInterval(()=>{
    const q=Math.min(1,(Date.now()-start)/ms);
    if(!o.isConnected||q>=1){clearInterval(timer);o.classList.add('done');setTimeout(()=>o.remove(),350);return}
    text.textContent=still?word:word.slice(0,Math.floor(Math.max(0,q-.08)/.62*word.length));
    fill.style.width=Math.floor(q*14)/14*100+'%';hint.textContent=q<.7?'> typing_':q<.92?'> loading timeline_':'> welcome ♡';
    o.classList.toggle('jolt',!still&&q>.72&&q<.8);
  },60);
}
window.dittoTwitter=async function(ratesFor){
  home.querySelector('.ditto-page')?.remove();await load();
  root=el('div','ditto-page');const head=el('div','ditto-page-head');body=el('div','ditto-page-body tw');
  head.append(btn('ditto-btn','‹ 返回',()=>root.remove()),el('strong','','Twitto'),btn('ditto-btn','设置',()=>show(config)));
  root.append(head,body);home.append(root);if(!ratesFor)boot();show(()=>ratesFor&&data.acc[ratesFor]?rates(ratesFor):timeline());
};
})();
