/* DITTO 主屏幕：拖曳排列、资料夹、Milk、通讯录 */
(function(){
const home=document.getElementById('ditto-home-screen'),grid=home&&home.querySelector('.ditto-grid');if(!grid)return;
const APPS={chat:['Milk','comments'],cards:['自定义回复','comment-dots'],personas:['通讯录','users'],appearance:['外观设置','palette'],backup:['数据管理','database'],twitter:['Twitto','feather'],install:['桌面App','mobile-screen']};
const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e};
const btn=(cls,text,fn)=>{const b=el('button',cls,text);b.type='button';if(fn)b.onclick=fn;return b};
const icon=id=>{const s=el('span','ditto-icon');s.append(el('i','fas fa-'+APPS[id][1]));return s};
const key=(id,k)=>APP_PREFIX+id+'_'+k,get=(id,k)=>localforage.getItem(key(id,k)),put=(id,k,v)=>localforage.setItem(key(id,k),v);
const store=(k,v)=>{try{if(v===undefined)return JSON.parse(localStorage.getItem(k));localStorage.setItem(k,JSON.stringify(v))}catch(e){return null}};

/* ── 多页排列与资料夹 ── */
let pages=store('ditto-layout')||[Object.keys(APPS)];
if(!Array.isArray(pages[0]))pages=[pages];
if(!JSON.stringify(pages).includes('"twitter"'))pages[pages.length-1].push('twitter');
if(!JSON.stringify(pages).includes('"install"')){
  const p=pages.find(x=>x.includes('twitter'));if(p)p.splice(p.indexOf('twitter')+1,0,'install');else pages[pages.length-1].push('install');
}
let cur=0,layout=pages[0],drag=null,moved=false;
const dots=el('div','ditto-dots');grid.after(dots);
function go(n){
  const next=Math.max(0,Math.min(pages.length-1,n)),dir=Math.sign(next-cur);cur=next;render();
  if(dir){grid.style.setProperty('--from',dir*48+'px');grid.classList.remove('ditto-slide');void grid.offsetWidth;grid.classList.add('ditto-slide')}
}
function save(){
  const here=pages[cur];
  pages=pages.map(p=>p.map(x=>x.apps&&x.apps.length<2?x.apps[0]:x).filter(Boolean));
  const now=pages[cur];pages=pages.filter(p=>p.length);if(!pages.length)pages=[[]];
  cur=pages.includes(now)?pages.indexOf(now):Math.min(cur,pages.length-1);
  store('ditto-layout',pages);render();
}
function render(){
  layout=pages[cur];
  grid.replaceChildren(...layout.map((item,i)=>{
    const b=btn('ditto-launch');b.dataset.i=i;
    if(item.apps){const box=el('span','ditto-icon ditto-folder');item.apps.slice(0,4).forEach(id=>box.append(el('i','fas fa-'+APPS[id][1])));b.append(box,el('span','ditto-label',item.name))}
    else b.append(icon(item),el('span','ditto-label',APPS[item][0]));
    b.onclick=()=>{if(moved)return;item.apps?folder(item):open(item)};return b}));
  dots.replaceChildren(...(pages.length>1?pages.map((_,i)=>{const d=btn(i===cur?'on':'','',()=>go(i));d.setAttribute('aria-label','第 '+(i+1)+' 页');return d}):[]));
}
home.addEventListener('pointerdown',e=>{
  if(e.button!==0||e.target.closest('.ditto-page'))return;
  const b=e.target.closest('.ditto-grid .ditto-launch');moved=false;
  drag={b,x:e.clientX,y:e.clientY,item:b&&layout[+b.dataset.i],ghost:null,timer:0,edge:0};
});
function flip(dir){
  const item=drag.item;
  if(dir>0&&cur===pages.length-1){if(layout.length===1&&layout[0]===item)return;pages.push([])}
  if(dir<0&&cur===0){if(layout.length===1&&layout[0]===item)return;pages.unshift([]);cur=1;layout=pages[1]}
  const from=layout.indexOf(item);if(from>=0)layout.splice(from,1);
  go(cur+dir);
}
addEventListener('pointermove',e=>{
  if(!drag)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
  if(!moved&&Math.hypot(dx,dy)<8)return;moved=true;if(!drag.item)return;
  if(!drag.ghost){const g=drag.ghost=drag.b.cloneNode(true);g.className='ditto-launch ditto-ghost';home.append(g);drag.b.style.opacity=.25}
  drag.ghost.style.left=e.clientX-40+'px';drag.ghost.style.top=e.clientY-40+'px';
  const r=home.getBoundingClientRect(),edge=e.clientX<r.left+28?-1:e.clientX>r.right-28?1:0;
  if(edge!==drag.edge){clearTimeout(drag.timer);drag.edge=edge;if(edge)drag.timer=setTimeout(()=>{if(drag){flip(edge);drag.edge=0}},650)}
});
function end(e,cancel){
  if(!drag)return;const d=drag;drag=null;clearTimeout(d.timer);d.ghost?.remove();
  if(!moved)return;
  if(!d.item){const dx=e.clientX-d.x;if(!cancel&&Math.abs(dx)>50&&Math.abs(dx)>Math.abs(e.clientY-d.y))go(cur+(dx<0?1:-1));return}
  const src=d.item,from=layout.indexOf(src);
  const t=!cancel&&document.elementFromPoint(e.clientX,e.clientY),to=t&&t.closest('.ditto-grid .ditto-launch');
  if(to){const j=+to.dataset.i,dst=layout[j],r=to.getBoundingClientRect(),pos=(e.clientX-r.left)/r.width;
    if(dst!==src){if(from>=0)layout.splice(from,1);const k=layout.indexOf(dst);
      if(!src.apps&&pos>.22&&pos<.78)layout[k]=dst.apps?{name:dst.name,apps:[...dst.apps,src]}:{name:'资料夹',apps:[dst,src]};
      else layout.splice(k+(pos>.5?1:0),0,src)}}
  else if(from<0)layout.push(src);
  else if(t&&home.contains(t)){layout.splice(from,1);layout.push(src)}
  save();
}
addEventListener('pointerup',e=>end(e,false));
addEventListener('pointercancel',e=>end(e,true));

/* ── 主屏背景（在外观设置里添加） ── */
const BG=APP_PREFIX+'dittoHomeBg',veil='color-mix(in srgb,var(--primary-bg) 30%,transparent)';
function paint(src){home.style.background=src?`linear-gradient(${veil},${veil}),url("${src}") center/cover`:'';home.classList.toggle('has-bg',!!src)}
localforage.getItem(BG).then(paint);
const panel=document.getElementById('appearance-panel-background');
if(panel){
  const box=el('div','ditto-bg-set'),label=el('label','ditto-btn','添加手机主屏背景'),file=el('input');file.type='file';file.accept='image/*';file.hidden=true;label.append(file);
  box.append(label,btn('ditto-btn','移除主屏背景',async()=>{await localforage.removeItem(BG);paint()}));panel.prepend(box);
  file.onchange=()=>{const f=file.files[0];if(!f)return;const img=new Image();
    img.onload=async()=>{const z=Math.min(1,1600/Math.max(img.width,img.height)),c=el('canvas');c.width=img.width*z;c.height=img.height*z;c.getContext('2d').drawImage(img,0,0,c.width,c.height);URL.revokeObjectURL(img.src);file.value='';
      const data=c.toDataURL('image/jpeg',.85);try{await localforage.setItem(BG,data);paint(data);alert('主屏背景已更新')}catch(e){alert('保存失败，请换一张较小的图片')}};
    img.onerror=()=>alert('无法读取这张图片');img.src=URL.createObjectURL(f)};
}

/* ── 转场：对焦显影 ── */
function flash(mode){
  const v=el('div','ditto-veil '+(mode||''));document.body.append(v);
  if(mode!=='cover')setTimeout(()=>v.remove(),520);
}
let wasOpen=home.style.display==='flex';
new MutationObserver(()=>{const open=home.style.display==='flex';if(wasOpen&&!open)flash();wasOpen=open}).observe(home,{attributes:true,attributeFilter:['style']});

/* ── 分页外壳 ── */
function leave(p){if(!p||p.classList.contains('out'))return;p.classList.add('out');setTimeout(()=>p.remove(),280)}
function section(parent,title,ic){const h=el('p','dt-label');h.append(el('i','fas fa-'+ic),el('span','',title));const card=el('div','dt-card');parent.append(h,card);return card}
function tile(ic,color,title,desc,fn){const b=btn('dt-tile','',fn),i=el('span','dt-ico'),m=el('span','ditto-mid');i.style.background=color;i.append(el('i','fas fa-'+ic));m.append(el('b','',title),el('small','',desc));b.append(i,m,el('i','fas fa-chevron-right dt-go'));return b}
window.dittoUI={section,tile};
function page(title){
  const old=[...home.querySelectorAll('.ditto-page')];setTimeout(()=>old.forEach(p=>p.remove()),420);
  const p=el('div','ditto-page'),head=el('div','ditto-page-head'),body=el('div','ditto-page-body');
  const sq=(label,ic,fn)=>{const b=btn('dt-sq','',fn);b.setAttribute('aria-label',label);b.append(el('i','fas fa-'+ic));return b};
  const t=el('strong');t.append(el('i','fas fa-'+({'Milk':'comments','通讯录':'users','切换角色':'users','新增联络人':'user-plus','梦角设置':'user-pen'}[title]||'folder-open')),el('span','',title));
  head.append(sq('返回','arrow-left',()=>leave(p)),t,sq('关闭','xmark',()=>leave(p)));if(['Milk','通讯录','切换角色','新增联络人'].includes(title))head.replaceChildren(btn('ditto-btn','‹ 返回',()=>leave(p)),el('strong','',title));p.append(head,body);home.append(p);body.head=head;return body;
}
function folder(item){
  const body=page(item.name),name=el('input');name.value=item.name;name.setAttribute('aria-label','资料夹名称');
  name.onchange=()=>{item.name=name.value.trim()||'资料夹';save()};body.append(name);
  item.apps.forEach(id=>{const row=el('div','ditto-row'),go=btn('ditto-main',null,()=>{body.parentNode.remove();open(id)});go.append(icon(id),el('span','',APPS[id][0]));
    row.append(go,btn('ditto-btn','移出',()=>{item.apps=item.apps.filter(a=>a!==id);layout.splice(layout.indexOf(item)+1,0,id);body.parentNode.remove();save()}));body.append(row)});
}
function open(id){
  if(id==='chat')return milk();
  if(id==='personas')return contacts();
  if(id==='install')return window.dittoInstall(()=>open('backup'));
  if(id==='twitter')return window.dittoTwitter();
  home.style.display='none';
  document.getElementById({cards:'custom-replies-function',appearance:'appearance-settings',backup:'data-settings'}[id])?.click();
}

/* ── 角色资料 ── */
async function load(s){
  const [cs,av,pr,ms,group]=await Promise.all(['chatSettings','partnerAvatar','dittoProfile','chatMessages','partnerPersonas'].map(k=>get(s.id,k)));
  const current=s.id===SESSION_ID,conf=current?settings:(cs||{}),list=current&&typeof messages!=='undefined'?messages:(ms||[]);
  return {s,current,conf,av,pr:pr||{},list,group:group||[],name:conf.partnerName||'梦角',show:(pr&&pr.remark)||conf.partnerName||'梦角'};
}
function face(c,group){
  const a=el('span','ditto-face');
  if(c.av&&!group){const i=el('img');i.src=c.av;i.alt='';a.append(i)}
  else a.textContent=(group?c.s.name:c.show).slice(0,1);
  return a;
}
const time=m=>m?new Date(m.timestamp).getTime():0;
const markRead=()=>{if(typeof SESSION_ID!=='undefined'&&SESSION_ID){const r=store('ditto-read')||{};r[SESSION_ID]=Date.now();store('ditto-read',r)}};
function enter(id){
  if(id===SESSION_ID){markRead();home.querySelector('.ditto-page')?.remove();home.style.display='none';return}
  const r=store('ditto-read')||{};r[id]=Date.now();store('ditto-read',r);
  sessionStorage.setItem('ditto-open','chat');flash('cover');setTimeout(()=>{location.hash=id;location.reload()},320);
}
const latest=list=>[...list].reverse().find(m=>m.sender!=='system');
function stamp(t){
  const d=new Date(t),now=new Date(),days=Math.round((new Date(now).setHours(0,0,0,0)-new Date(d).setHours(0,0,0,0))/864e5);
  if(days===0)return d.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});
  if(days===1)return '昨天';
  return (d.getFullYear()===now.getFullYear()?'':d.getFullYear()+'/')+(d.getMonth()+1)+'/'+d.getDate();
}
async function milk(){
  const body=page('Milk');
  const sig=()=>{const m=typeof messages!=='undefined'&&latest(messages);return (window.dittoRev||0)+','+(m?[messages.length,m.id,m.status,m.deleted,settings.readReceiptsEnabled].join():'')};
  let seen=sig();await fill(body);
  const timer=setInterval(()=>{if(!body.isConnected)return clearInterval(timer);const next=sig();if(next!==seen){seen=next;fill(body)}},1000);
}
async function fill(body){
  const read=store('ditto-read')||{},all=await Promise.all(sessionList.map(load));
  all.sort((a,b)=>(time(latest(b.list))||b.s.createdAt)-(time(latest(a.list))||a.s.createdAt));
  body.replaceChildren(...all.map(c=>{
    const id=c.s.id,last=latest(c.list),g=c.group.length>0;
    if(!(id in read))read[id]=Date.now();
    const unread=c.list.filter(m=>m.sender!=='user'&&m.sender!=='system'&&time(m)>read[id]).length;
    const b=btn('ditto-row ditto-main ditto-chat-row',null,()=>enter(id)),mid=el('span','ditto-mid'),side=el('span','ditto-side');
    mid.append(el('b','',g?c.s.name+'（群聊）':c.show),el('small','',!last?'还没有消息':last.deleted?'消息已删除':last.text||'[图片／其他消息]'));
    if(last){side.append(el('small','',stamp(last.timestamp)));
      if(last.sender==='user'&&!last.ghostMessage&&c.conf.readReceiptsEnabled!==false){
        const r=el('i','fas fa-'+(last.status==='read'?'check-double':'check'));r.title=last.status==='read'?'已读':'已送达';r.setAttribute('aria-label',r.title);side.append(r)}}
    if(unread)side.append(el('em','',unread>99?'99+':unread));
    b.append(face(c,g),mid,side);return b}));
  store('ditto-read',read);
}
async function contacts(switching){
  const body=page(switching?'切换角色':'通讯录');
  if(!switching){
    body.head.append(btn('ditto-btn','新增联络人',addContact));
    contactsBody=body;
    const list=await requests();
    if(list.length){body.append(el('h3','','新的朋友'));
      const more=el('details','tw-older');list.slice().reverse().forEach((r,i)=>{const row=el('div','ditto-row ditto-req'),mid=el('span','ditto-mid');
        mid.append(el('b','',r.name),el('small','',r.hello));row.append(mid,el('small','',{pending:'待通过',passed:'已通过',expired:'申请逾期'}[r.status]));
        if(r.status==='expired')row.append(btn('ditto-btn','重新申请',async()=>{await send(r.name,r.hello,r.id);contacts()}));(i<2?body:more).append(row)});
      if(list.length>2){more.prepend(el('summary','','更早的申请（'+(list.length-2)+'）'));body.append(more)}
      body.append(el('h3','','联系人'))}
  }
  const all=await Promise.all(sessionList.map(load)),people=body;
  all.forEach(c=>{
    const b=btn('ditto-row ditto-main',null,()=>switching?use(c.s.id):profile(c)),mid=el('span','ditto-mid');
    mid.append(el('b','',c.show));b.append(face(c),mid);if(switching&&c.current)b.append(el('em','','当前'));people.append(b)});
}
function use(id){
  if(id===SESSION_ID){home.querySelector('.ditto-page')?.remove();return}
  flash('cover');setTimeout(()=>{location.hash=id;location.reload()},320);
}
const pill=document.getElementById('ditto-home-partner');
if(pill){pill.setAttribute('role','button');pill.tabIndex=0;pill.setAttribute('aria-label','切换当前角色');pill.style.cursor='pointer';
  pill.onclick=()=>contacts(true);pill.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();contacts(true)}}}
function profile(c){
  const body=page('梦角设置'),pic=el('div','dt-hero');pic.append(face(c));body.append(pic);let box=section(body,'基本资料','user');
  const field=(label,value,type='text')=>{const l=el('label','',label),i=el(type==='area'?'textarea':'input');if(type!=='area')i.type=type;if(type!=='file')i.value=value;l.append(i);box.append(l);return i};
  const name=field('名字',c.name),remark=field('备注名（列表优先显示）',c.pr.remark||'');box=section(body,'形象','image');const file=field('更换头像','', 'file');file.accept='image/*';
  const redraw=()=>pic.replaceChildren(face({...c,pr:{}}));
  file.onchange=()=>{const f=file.files[0];if(!f)return;const img=new Image();img.onload=()=>{const cv=el('canvas'),n=Math.min(img.width,img.height),z=Math.min(n,400);cv.width=cv.height=z;cv.getContext('2d').drawImage(img,(img.width-n)/2,(img.height-n)/2,n,n,0,0,z,z);c.av=cv.toDataURL('image/jpeg',.85);URL.revokeObjectURL(img.src);redraw()};img.src=URL.createObjectURL(f)};
  box=section(body,'聊天设置 — 节奏（此角色专属）','hourglass-half');
  const min=field('最短回复延迟（秒）',(c.conf.replyDelayMin||3000)/1000,'number'),max=field('最长回复延迟（秒）',(c.conf.replyDelayMax||7000)/1000,'number');
  const typing=field('输入中泡泡文字（留空用默认）',c.conf.typingText||'');
  const links=section(body,'快捷入口','bolt');links.append(tile('feather','#4a90d9','Twitto 发文机率','梦角的发推与回复设置',()=>window.dittoTwitter(c.s.id)),tile('comments','#2bb58a','进入聊天','打开和梦角的聊天室',()=>enter(c.s.id)));
  body.append(btn('dt-primary','保存',async()=>{
    const lo=Math.max(1,+min.value||3),hi=Math.max(lo,+max.value||7),patch={partnerName:name.value.trim()||c.name,replyDelayMin:lo*1000,replyDelayMax:hi*1000,typingText:typing.value.trim()};
    await put(c.s.id,'chatSettings',Object.assign(c.current?settings:c.conf,patch));
    await put(c.s.id,'dittoProfile',{remark:remark.value.trim()});
    if(c.av)await put(c.s.id,'partnerAvatar',c.av);
    if(!c.group.length){c.s.name=patch.partnerName;await localforage.setItem(APP_PREFIX+'sessionList',sessionList)}
    if(c.current){DOMElements.partner.name.textContent=patch.partnerName;if(c.av)updateAvatar(DOMElements.partner.avatar,c.av)}
    contacts()}));section(body,'危险操作','triangle-exclamation').append(tile('user-minus','#c8545c','删除角色','连同全部聊天记录，无法复原',async()=>{
    if(sessionList.length<2)return alert('至少要保留一个角色。');
    if(!confirm(`删除「${c.name}」和全部聊天记录？无法复原。`))return;
    sessionList.splice(sessionList.indexOf(c.s),1);await localforage.setItem(APP_PREFIX+'sessionList',sessionList);
    await Promise.all((await localforage.keys()).filter(k=>k.startsWith(key(c.s.id,''))).map(k=>localforage.removeItem(k)));
    if(c.current){location.hash=sessionList[0].id;location.reload()}else contacts()}));
}
/* ── 好友申请 ── */
const REQ=APP_PREFIX+'dittoFriendRequests';
let contactsBody=null,busy=false;
const requests=async()=>(await localforage.getItem(REQ))||[];
function toast(text){const t=el('div','ditto-toast',text);t.setAttribute('role','status');document.body.append(t);setTimeout(()=>t.remove(),3200)}
async function send(name,hello,id){
  const list=(await requests()).filter(r=>r.id!==id&&!(r.name===name&&r.status!=='passed'));
  list.push({id:Date.now().toString(36),name,hello,status:'pending',due:Date.now()+6000+Math.random()*114000,ok:Math.random()>=.05});
  await localforage.setItem(REQ,list);toast('好友申请已发送，待通过');
}
async function accept(r){
  const id=await createNewSession(false),at=new Date(r.due);
  sessionList.find(x=>x.id===id).name=r.name;await localforage.setItem(APP_PREFIX+'sessionList',sessionList);
  await put(id,'chatSettings',{...settings,partnerName:r.name,typingText:''});
  let off=[];try{off=JSON.parse(localStorage.getItem('disabledReplyItems')||'[]')}catch(e){}
  (window.customReplyGroups||[]).forEach(g=>{if(g.disabled)off=off.concat(g.items||[])});
  const pool=(typeof customReplies!=='undefined'?customReplies:[]).filter(t=>t&&!off.includes(t));
  const text=pool.length?pool[Math.floor(Math.random()*pool.length)]:'你好，我通过了你的好友申请。';
  await put(id,'chatMessages',[{id:Date.now(),sender:r.name,text,timestamp:at,status:'received',favorited:false,note:null,replyTo:null,type:'normal'}]);
  const read=store('ditto-read')||{};read[id]=r.due-1;store('ditto-read',read);
}
setInterval(async()=>{
  if(busy||typeof SESSION_ID==='undefined'||!SESSION_ID)return;busy=true;
  try{
    const due=(await requests()).filter(r=>r.status==='pending'&&Date.now()>=r.due);
    for(const r of due){
      if(r.ok)await accept(r);
      const list=await requests(),x=list.find(y=>y.id===r.id);if(x)x.status=r.ok?'passed':'expired';
      await localforage.setItem(REQ,list);
      toast(r.ok?r.name+' 通过了你的好友申请':r.name+'：申请逾期');
    }
    if(due.length){window.dittoRev=(window.dittoRev||0)+1;if(contactsBody&&contactsBody.isConnected&&!contactsBody.parentNode.classList.contains('out'))contacts()}
  }catch(e){console.error(e)}finally{busy=false}
},1000);
function addContact(){
  const body=page('新增联络人'),q=el('input'),out=el('div');
  q.type='search';q.placeholder='搜寻联系人';q.enterKeyHint='search';q.setAttribute('aria-label','搜寻联系人');body.append(q,out);q.focus();
  q.onkeydown=async e=>{
    if(e.key!=='Enter'||e.isComposing)return;e.preventDefault();
    const name=q.value.trim();out.replaceChildren();if(!name)return;
    const all=await Promise.all(sessionList.map(load)),have=all.find(c=>c.name===name),waiting=(await requests()).some(r=>r.name===name&&r.status==='pending');
    const row=el('div','ditto-row'),face_=el('span','ditto-face',name.slice(0,1));row.append(face_,el('b','',name));out.replaceChildren(row);
    if(have){out.append(btn('ditto-btn','已新增（查看资料）',()=>profile(have)));return}
    const l=el('label','','验证消息'),hello=el('input');hello.value='你好，我是'+(settings.myName||'我');l.append(hello);
    const b=btn('ditto-btn',waiting?'已发送':'发送好友申请',async()=>{b.disabled=true;hello.disabled=true;b.textContent='已发送';await send(name,hello.value.trim())});
    b.disabled=hello.disabled=waiting;out.append(l,b);
  };
}

/* 离开聊天回主屏时记为已读 */
document.getElementById('ditto-home-return')?.addEventListener('click',()=>{markRead();home.querySelector('.ditto-page')?.remove()});
render();
window.dittoOpen=open;
})();
