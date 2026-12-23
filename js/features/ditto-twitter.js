/* DITTO Twitter：本机模拟的社交主页，路人账号全部为虚拟 */
(function(){
const home=document.getElementById('ditto-home-screen');if(!home)return;
const HOUR=36e5,KEY=()=>APP_PREFIX+'dittoTwitter';
const el=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e};
const btn=(c,x,f)=>{const b=el('button',c,x);b.type='button';b.onclick=f;return b};
const rnd=(a,b)=>a+Math.random()*(b-a),int=(a,b)=>Math.floor(rnd(a,b+1)),pick=a=>a[Math.floor(Math.random()*a.length)];
const lines=s=>String(s||'').split('\n').map(x=>x.trim()).filter(Boolean);
const wan=n=>n>=1e4?(n/1e4).toFixed(2).replace(/\.?0+$/,'')+'万':Math.round(n).toLocaleString('en-US');
const color=h=>{let n=0;for(const c of h)n=(n*31+c.codePointAt(0))%360;return `hsl(${n} 24% 56%)`};
const LIB={pre:'今天也在\n橘子\n早八\n路过的\n想睡的\n雪天\n放学后的\n软糖',suf:'蹲更新\n汽水\n困困\n观众\n小熊\n邮差\n值日生\n汽笛',
 handle:'snow\nnemui\norange\nmint\nfilm\nhikari\nmochi\nrain',open:'啊啊啊\n救命\n等一下\n呜呜\n好耶\n\n\n',
 body:'这也太甜了吧\n祝你们天天开心\n好喜欢这张的感觉\n请继续更新\n今天被治愈到了\n我先磕为敬\n要一直好好的\n是谁让你这么开心',tail:'！\n～\n。\n（撒花）\n……\n\n'};
let data=null,view=null,busy=false,cur='me';
const save=()=>localforage.setItem(KEY(),data);
const sget=(id,k)=>localforage.getItem(APP_PREFIX+id+'_'+k);
const freshMode=()=>({mode:'normal',followers:0,nextAt:0,boost:0});
async function account(id){
  let a=data.acc[id];
  if(!a){
    const isMe=id==='me',cur=isMe?SESSION_ID:id,cs=await sget(cur,'chatSettings')||{},conf=cur===SESSION_ID?settings:cs;
    a=data.acc[id]={id,name:(isMe?conf.myName:conf.partnerName)||(isMe?'我':'梦角'),handle:(isMe?'me_':'dream_')+Math.random().toString(36).slice(2,7),bio:'',banner:'',
      avatar:await sget(cur,isMe?'myAvatar':'partnerAvatar')||'',following:isMe||(data.acc.me&&data.acc.me.private)?[]:['me'],group:'',setup:false,...freshMode()};
  }
  return a;
}
async function load(){
  data=data||await localforage.getItem(KEY())||{acc:{},tweets:[],fans:[],lib:{...LIB}};
  data.req=data.req||{};data.incoming=data.incoming||[];data.followAt=data.followAt||{};
  const before=Object.keys(data.acc).length+','+data.tweets.length;
  await account('me');for(const s of sessionList)await account(s.id);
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
async function cardOf(id){
  const a=data.acc[id];let pool=(id===SESSION_ID?customReplies:await sget(id,'customReplies'))||[];
  const groups=(id===SESSION_ID?window.customReplyGroups:await sget(id,'customReplyGroups'))||[];
  const g=groups.find(x=>x.name===a.group);let off=[];try{off=JSON.parse(localStorage.getItem('disabledReplyItems')||'[]')}catch(e){}
  groups.forEach(x=>{if(x.disabled)off=off.concat(x.items||[])});
  if(g&&g.items&&g.items.length)pool=g.items;
  pool=pool.filter(t=>t&&!off.includes(t));return pool.length?pick(pool):'……';
}
/* ── 梦角机率、表情包 ── */
const RATES={post:['自动发推',50],comment:['评论推文',90],reply:['回复留言',80],sticker:['附带表情包',30],emoji:['附带 Emoji',30],follow:['关注其他梦角',30]};
const rate=(id,k)=>{const r=(data.acc[id]||{}).rates||{};return r[k]??RATES[k][1]};
const hit=(id,k)=>Math.random()*100<rate(id,k);
const stickersOf=async id=>(id===SESSION_ID?stickerLibrary:await sget(id,'stickerLibrary'))||[];
async function extras(id){
  const o={text:await cardOf(id)},st=await stickersOf(id),em=(typeof customEmojis!=='undefined'&&customEmojis.length?customEmojis:['❄️','🎞️','🤍','🌙']);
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
  const dreams=(a.couple?[a.dream]:by==='me'?a.following:[by]).filter(x=>x!=='me'&&data.acc[x]&&!data.acc[x].couple);
  const n=Math.min(36,Math.max(3,Math.round(Math.sqrt(a.followers)/5)+int(1,6)));
  for(let i=0;i<n;i++)t.c.push({id:t.id+'c'+i,who:fan().id,text:fanText(),at:now+rnd(5e3,3*HOUR)*(i+1)/n,p:i&&Math.random()<.45?t.c[int(0,i-1)].id:'',...stat(a.followers,.04)});
  for(const d of dreams){
    const target=Math.random()<.5?pick(t.c):null,at=Math.max(now+rnd(8e3,9e4),target?target.at+5e3:0);
    if(!hit(d,d!==t.author?'comment':'reply'))continue;
    if(d!==t.author)t.c.push({id:t.id+d,who:d,...await extras(d),at,p:target?target.id:'',...stat(data.acc[d].followers,.1)});
    else if(target)t.c.push({id:t.id+d,who:d,...await extras(d),at,p:target.id,...stat(a.followers,.05)});
  }
  data.tweets.unshift(t);data.tweets.length=Math.min(data.tweets.length,150);await save();return t;
}
/* ── 关注者涨跌 ── */
function step(a,at){
  if(a.boost&&at>=a.boost){a.boost=0;a.mode=a.followers>=7000?'star':'normal'}
  const star=a.mode==='star'||a.boost;
  if(!star&&Math.random()<.001){a.followers+=3344;a.boost=at+72*HOUR;return true}
  const pct=star?(Math.random()<.7?rnd(1,20):rnd(-10,0)):rnd(-2,2);
  a.followers=Math.max(0,Math.round(a.followers*(1+pct/100)));return false;
}
const interval=a=>rnd(a.mode==='star'||a.boost?5:10,20)*HOUR;
async function tick(){
  if(busy||typeof SESSION_ID==='undefined'||!SESSION_ID)return;busy=true;
  try{
    await load();const now=Date.now();let changed=false;
    for(const a of Object.values(data.acc)){
      if(!a.setup)continue;if(!a.nextAt){a.nextAt=now+interval(a);changed=true}
      let n=0;while(a.nextAt<=now&&n++<60){step(a,a.nextAt);a.nextAt+=interval(a);changed=true}
      if(n&&a.id!=='me'&&!a.couple&&hit(a.id,'post')){const x=await extras(a.id);await post(a.id,x.text,a.id,{sticker:x.sticker})}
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
function show(fn){view=fn;cur='';root.classList.remove('on-profile');body.replaceChildren();fn();body.scrollTop=0}
/* ── 关注与审批 ── */
const follows=(a,b)=>data.acc[a].following.includes(b);
function setFollow(a,b,on){
  if(follows(a,b)===on)return;const f=data.acc[a].following;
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
  const draw=()=>{const a=data.acc[id];if(!a||!a.cyc){box.replaceChildren(el('strong','','Twitter'),el('small','tw-sign','资料准备中…'));return}
    const names=dreamsList().filter(x=>x.id!==id&&follows(id,x.id)).map(x=>x.name).join('、')||'无';
    box.replaceChildren(el('strong','','Twitter 关注动态'),...[
      '是否关注你：'+(follows(id,'me')?'正在关注':'未关注'),
      '关注中的梦角：'+names,
      '本周取关你的机率：'+a.cyc.wp.toFixed(1)+'%（'+left(a.cyc.w)+'后判定）',
      '本轮取关梦角的机率：'+a.cyc.dp.toFixed(1)+'%（'+left(a.cyc.d)+'后判定）',
      ...a.cyc.log.map(l=>new Date(l.at).toLocaleDateString('zh-CN')+' '+l.text)].map(t=>el('small','tw-sign',t)))};
  draw();const timer=setInterval(()=>{if(!box.isConnected)return clearInterval(timer);draw()},1000);
};
async function social(){
  let changed=cycles();const now=Date.now(),me=data.acc.me;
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
function name(x){const d=el('span');d.append(el('b','',x.name),el('small','',' @'+x.handle));return d}
function stats(o){const d=el('div','tw-st'),c=o.c?o.c.filter(x=>x.at<=Date.now()).length:o.n||0;
  [['回复','comment',true,c],['转发','retweet',false,grown(o.r,o.at)],['喜欢','heart',!o.liked,grown(o.l,o.at)+(o.liked?1:0)],['查看','chart-simple',false,grown(o.v,o.at)]].forEach(([k,i,far,n])=>{const x=el('span');x.title=k;x.append(ico(i,far),el('em','',wan(n)));d.append(x)});
  d.append(ico('arrow-up-from-bracket'));return d}
function row(t){const a=who(t.by),b=btn('tw-post','',()=>show(()=>tweet(t.open||t.id))),m=el('div');m.append(name(a),el('small','',' · '+ago(t.at)));
  if(t.author!==t.by)m.append(el('small','tw-sign','— '+who(t.author).name));m.append(el('p','',t.text),...extraNodes(t),stats(t));b.append(avatar(a,40),m);return b}
function tabs(active){const n=el('div','tw-tabs');
  Object.values(data.acc).sort((a,b)=>(b.id==='me')-(a.id==='me')).forEach(a=>n.append(btn(a.id===active?'on':'',a.id==='me'?'我':a.couple?'♡ '+a.name:a.name,()=>show(()=>profile(a.id)))));return n}
const ico=(n,far)=>el('i',(far?'far':'fas')+' fa-'+n);
function round(label,icon,fn){const b=btn('tw-round','',fn);b.setAttribute('aria-label',label);b.append(ico(icon));return b}
let feed='posts';
function profile(id){
  const a=data.acc[id];if(!a)return profile('me');cur=id;root.classList.add('on-profile');
  const own=id==='me'||a.couple,known=a.following.filter(x=>data.acc[x]),mine=data.tweets.filter(t=>t.by===id);
  const bn=el('div','tw-banner');if(a.banner)bn.style.backgroundImage=`url("${a.banner}")`;
  const menu=el('div','tw-menu');menu.hidden=true;
  const item=(t,fn)=>menu.append(btn('tw-item',t,fn));
  item('设置（路人字卡库）',()=>show(config));
  if(!own){
    const pair=data.acc['couple:'+id];
    item(pair?'前往情侣号':data.invite&&data.invite[id]?'情侣号邀请已发送':'邀请开情侣号',async()=>{if(pair)return show(()=>profile(pair.id));data.invite={...data.invite,[id]:Date.now()+rnd(6e3,12e4)};await save();show(()=>profile(id))});
    item('让 TA 发一条',async()=>{const x=await extras(id);await post(id,x.text,id,{sticker:x.sticker});show(()=>profile(id))});
    item('TA 的发文机率与关注动态',()=>show(()=>rates(id)));
    item('编辑 TA 的资料',()=>show(()=>edit(id)));
    if(follows(id,'me'))item('移除这位关注者',async()=>{setFollow(id,'me',false);data.followAt[id]=Date.now()+rnd(1,6)*HOUR;await save();show(()=>profile(id))});
  }
  if(a.couple)item('让 TA 发一条',async()=>{const x=await extras(a.dream);await post(id,x.text,a.dream,{sticker:x.sticker});show(()=>profile(id))});
  bn.append(round('返回主屏','arrow-left',()=>root.remove()),round('更多','ellipsis',()=>menu.hidden=!menu.hidden));
  const head=el('div','tw-head');head.append(avatar(a,76),own?btn('tw-pill',a.setup?'编辑':'初次设置',()=>show(()=>edit(id))):followButton(a));
  head.lastChild.classList.add('tw-pill');
  const nums=el('div','tw-nums'),list=el('div','tw-follow');list.hidden=true;
  const f1=btn('tw-link','',()=>list.hidden=!list.hidden);f1.append(el('b','',known.length),el('small','',' 正在关注'));
  const f2=el('span');f2.append(el('b','',wan(a.followers)),el('small','',' 关注者'));nums.append(f1,f2);
  known.forEach(x=>{const f=data.acc[x],b=btn('tw-post','',()=>show(()=>profile(x)));b.append(avatar(f,32),name(f));list.append(b)});
  const title=el('div','tw-title');title.append(el('b','tw-name',a.name));if(a.private)title.append(ico('lock'));
  const tags=[a.couple?'在一起第 '+(Math.floor((Date.now()-a.since)/864e5)+1)+' 天':'',a.boost?'爆红中':a.mode==='star'?'万人迷':'',!own&&follows(id,'me')?'关注了你':''].filter(Boolean).join(' · ');
  const bar=el('div','tw-bar'),out=el('div');
  const draw=()=>{
    out.replaceChildren();[...bar.children].forEach(b=>b.classList.toggle('on',b.dataset.k===feed));
    if(locked(a))return out.append(el('p','tw-empty','这些推文受保护，关注通过后才能查看。'));
    if(feed==='replies')data.tweets.filter(t=>!locked(data.acc[t.by])).forEach(t=>t.c.filter(c=>c.who===id&&c.at<=Date.now()).forEach(c=>out.append(row({...t,by:id,author:id,text:c.text,sticker:c.sticker,images:[],at:c.at,c:[],v:c.v,l:c.l,r:c.r,open:t.id}))));
    else (feed==='likes'?(id==='me'?data.tweets.filter(t=>t.liked):[]):feed==='media'?mine.filter(t=>t.images&&t.images.length):mine).forEach(t=>out.append(row(t)));
    if(!out.childNodes.length)out.append(el('p','tw-empty','这里还没有内容'));
  };
  [['posts','推文'],['replies','回复'],['media','媒体'],['likes','喜欢']].forEach(([k,t])=>{const b=btn('',t,()=>{feed=k;draw()});b.dataset.k=k;bar.append(b)});
  body.append(bn,menu,head,title,el('small','','@'+a.handle),el('p','',a.bio));
  if(tags)body.append(el('small','tw-sign',tags));
  body.append(nums,list);if(id==='me')inbox();body.append(tabs(id),bar,out);draw();
  if(own)body.append(Object.assign(round('发推','feather',()=>show(()=>compose(id))),{className:'tw-round tw-fab'}));
}
function compose(id){
  const a=data.acc[id],box=el('textarea');box.placeholder='有什么新鲜事？';box.rows=4;box.setAttribute('aria-label','推文内容');
  body.append(btn('tw-link','‹ 取消',()=>show(()=>profile(id))),box);composer(id,a,box);
}
function composer(id,a,box){
  const more={images:[]},preview=el('div'),draw=()=>preview.replaceChildren(...extraNodes({...more,video:video.checked?dur.value:''}));
  const pickImg=el('label','ditto-btn','图片（最多 4 张）'),file=el('input');file.type='file';file.accept='image/*';file.multiple=true;file.hidden=true;pickImg.append(file);
  const video=el('input'),dur=el('input'),line=el('label','tw-check');video.type='checkbox';dur.value='0:15';dur.setAttribute('aria-label','视频时长');line.append(video,el('span','','显示为视频，时长'),dur);
  video.onchange=dur.oninput=draw;
  file.onchange=()=>{[...file.files].slice(0,4-more.images.length).forEach(f=>{const img=new Image();img.onload=()=>{const z=Math.min(1,1000/Math.max(img.width,img.height)),c=el('canvas');c.width=img.width*z;c.height=img.height*z;c.getContext('2d').drawImage(img,0,0,c.width,c.height);URL.revokeObjectURL(img.src);more.images.push(c.toDataURL('image/jpeg',.8));draw()};img.src=URL.createObjectURL(f)});file.value=''};
  const tray=el('div','tw-tray');tray.hidden=true;
  const st=btn('ditto-btn','表情包',async()=>{tray.hidden=!tray.hidden;if(tray.childNodes.length)return;
    const all=[...(typeof myStickerLibrary!=='undefined'?myStickerLibrary:[]),...await stickersOf(SESSION_ID)];
    if(!all.length)tray.append(el('small','','聊天室里还没有表情包'));
    all.forEach(src=>{const b=btn('tw-link','',()=>{more.sticker=src;tray.hidden=true;draw()});b.append(sticker(src));tray.append(b)})});
  const clear=btn('ditto-btn','清除附件',()=>{more.images=[];delete more.sticker;video.checked=false;draw()});
  body.append(pickImg,st,clear,tray,line,preview,btn('ditto-btn','发推',async()=>{
    const text=box.value.trim();if(!text&&!more.images.length&&!more.sticker)return;
    const t=await post(id,text,a.couple?'me':id,{...more,video:video.checked&&more.images.length?dur.value.trim()||'0:15':''});show(()=>tweet(t.id))}));
}
function rates(id){
  const a=data.acc[id],locked=!window._rcTwLocked||window._rcTwLocked(id);
  body.append(btn('tw-link','‹ 返回',()=>show(()=>profile(id))),el('b','tw-name',a.name+' · 发文机率'),
    el('small','tw-sign',locked?'反向模式下由系统锁定；只有作弊钥匙生效时才能调整。':'一般模式，可自由调整（0–100%）。'));
  const boxes=Object.entries(RATES).map(([k,[label]])=>{const i=field(label+'机率（%）',rate(id,k),'number');i.min=0;i.max=100;i.disabled=locked;return[k,i]});
  window.dittoTwStatus(body,id);
  if(!locked)body.append(btn('ditto-btn','保存',async()=>{if(window._rcTwLocked(id))return show(()=>rates(id));
    a.rates=Object.fromEntries(boxes.map(([k,i])=>[k,Math.min(100,Math.max(0,+i.value||0))]));await save();show(()=>profile(id))}));
}
function tweet(id){
  const t=data.tweets.find(x=>x.id===id);if(!t)return profile('me');if(locked(data.acc[t.by]))return profile(t.by);
  const a=who(t.by),d=new Date(t.at),top=el('div','tw-post');top.append(avatar(a,44),name(a));
  const meta=el('small','',d.toLocaleString('zh-CN',{dateStyle:'long',timeStyle:'short'})+' · '+wan(grown(t.v,t.at))+' 次查看');
  body.append(btn('tw-link','‹ 主页',()=>show(()=>profile(t.by))),top,el('p','tw-main',t.text),...extraNodes(t),meta,stats(t),
    btn('ditto-btn',t.liked?'已赞':'♡ 赞',async()=>{t.liked=!t.liked;await save();show(()=>tweet(id))}));
  const seen=t.c.filter(c=>c.at<=Date.now());
  const draw=(parent,depth)=>seen.filter(c=>c.p===parent).forEach(c=>{
    const w=who(c.who),n=el('div','tw-post'),m=el('div'),up=seen.find(x=>x.id===parent);n.style.paddingLeft=Math.min(depth,3)*18+'px';
    m.append(name(w),el('small','',' · '+ago(c.at)),el('small','tw-sign','回复 @'+who(up?up.who:t.by).handle),el('p','',c.text),...extraNodes(c),
      stats({...c,n:seen.filter(x=>x.p===c.id).length}),btn('tw-link','回复',()=>{replyTo=c.id;input.placeholder='回复 @'+w.handle;input.focus()}));
    n.append(avatar(w,34),m);body.append(n);draw(c.id,depth+1)});
  draw('',0);
  const input=el('input');input.placeholder='发表回复';input.setAttribute('aria-label','回复内容');replyTo=null;
  body.append(input,btn('ditto-btn','回复',async()=>{
    const text=input.value.trim();if(!text)return;const now=Date.now(),c={id:t.id+'m'+now,who:'me',text,at:now,p:replyTo||'',...stat(data.acc.me.followers,.05)};
    const target=t.c.find(x=>x.id===replyTo),d2=data.acc[target&&data.acc[target.who]?target.who:t.author];t.c.push(c);
    if(d2&&d2.id!=='me'&&!d2.couple&&hit(d2.id,'reply'))t.c.push({id:c.id+'r',who:d2.id,...await extras(d2.id),at:now+rnd(5e3,4e4),p:c.id,...stat(d2.followers,.05)});
    await save();show(()=>tweet(id))}));
}
function field(label,value,type){const l=el('label','',label),i=el(type==='area'?'textarea':type==='select'?'select':'input');
  if(type&&type!=='area'&&type!=='select')i.type=type;if(type!=='file'&&type!=='select')i.value=value;l.append(i);body.append(l);return i}
function image(input,max,done){input.accept='image/*';input.onchange=()=>{const f=input.files[0];if(!f)return;const img=new Image();img.onload=()=>{const z=Math.min(1,max/Math.max(img.width,img.height)),c=el('canvas');c.width=img.width*z;c.height=img.height*z;c.getContext('2d').drawImage(img,0,0,c.width,c.height);URL.revokeObjectURL(img.src);done(c.toDataURL('image/jpeg',.82))};img.src=URL.createObjectURL(f)}}
async function edit(id){
  const a=data.acc[id],draft={};body.append(btn('tw-link','‹ 取消',()=>show(()=>profile(id))));
  image(field('背景图','','file'),1200,v=>draft.banner=v);image(field('头像','','file'),400,v=>draft.avatar=v);
  const nm=field('名称',a.name),hd=field('帐号 ID',a.handle),bio=field('简介',a.bio,'area'),mode=field('帐号模式','','select');
  mode.add(new Option('普通人（0–365）','normal'));mode.add(new Option('万人迷（7000 以上）','star'));mode.value=a.mode;
  const num=field('关注者人数',a.followers,'number');
  let group,checks=[];
  if(id!=='me'&&!a.couple){
    group=field('推文与留言使用的字卡分组','','select');group.add(new Option('全部字卡',''));
    ((id===SESSION_ID?window.customReplyGroups:await sget(id,'customReplyGroups'))||[]).forEach(g=>group.add(new Option(g.name,g.name)));group.value=a.group;
  }
  if(id!=='me')body.append(el('b','','正在关注名单'));
  const priv=field('账号可见性','','select');priv.add(new Option('公开账号',''));priv.add(new Option('私人账号','1'));priv.value=a.private?'1':'';
  if(id==='me')body.lastChild.after(el('small','tw-sign','关注或取消关注请到对方主页操作。'));
  else Object.values(data.acc).filter(x=>x.id!==id).forEach(x=>{const l=el('label','tw-check'),c=el('input');c.type='checkbox';c.value=x.id;c.checked=a.following.includes(x.id);l.append(c,el('span','',x.name+' @'+x.handle));body.append(l);checks.push(c)});
  body.append(btn('ditto-btn','保存',async()=>{
    const f=Math.max(0,Math.round(+num.value||0)),changed=!a.setup||f!==a.followers||mode.value!==a.mode;
    if(changed&&(mode.value==='star'?f<7000:f>365))return alert(mode.value==='star'?'万人迷请输入 7000 以上':'普通人请输入 0–365');
    const h=hd.value.trim().replace(/^@/,'')||a.handle;
    Object.assign(a,draft,{name:nm.value.trim()||a.name,handle:h,bio:bio.value,private:!!priv.value,setup:true});
    if(group)a.group=group.value;
    checks.forEach(c=>setFollow(id,c.value,c.checked));
    if(changed){a.followers=f;a.mode=mode.value;a.boost=0;a.nextAt=Date.now()+interval(a)}
    await save();show(()=>profile(id))}));
}
function config(){
  body.append(btn('tw-link','‹ 返回',()=>show(()=>profile('me'))),el('small','tw-sign','路人字卡库：一行一个，会随机组合'));
  const names={pre:'暱称前半',suf:'暱称后半',handle:'帐号 ID 词根（英文）',open:'留言开头',body:'留言内容',tail:'留言结尾'};
  const boxes=Object.entries(names).map(([k,n])=>[k,field(n,data.lib[k],'area')]);
  body.append(btn('ditto-btn','保存',async()=>{boxes.forEach(([k,i])=>data.lib[k]=i.value);await save();show(()=>profile('me'))}));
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
window.dittoTwitter=async function(ratesFor){
  home.querySelector('.ditto-page')?.remove();await load();
  root=el('div','ditto-page');const head=el('div','ditto-page-head');body=el('div','ditto-page-body tw');
  head.append(btn('ditto-btn','‹ 返回',()=>root.remove()),el('strong','','Twitter'),btn('ditto-btn','设置',()=>show(config)));
  root.append(head,body);home.append(root);show(()=>ratesFor&&data.acc[ratesFor]?rates(ratesFor):profile('me'));
};
})();
