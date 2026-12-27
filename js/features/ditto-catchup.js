/* DITTO 离线补进度：网页关闭或被系统暂停时计时器不走，回来后按经过时间补算 */
(function(){
const KEY='ditto-alive',CAP=100;
let last=Number(localStorage.getItem(KEY))||0,busy=false,ready=0;
const ri=n=>Math.floor(Math.random()*n);
async function proactive(from,to){
  if(window._rcIsReverse&&window._rcIsReverse())return 0; // 反向模式本来就不主动发
  let total=0;
  for(const s of sessionList){
    const cur=s.id===SESSION_ID,get=k=>localforage.getItem(APP_PREFIX+s.id+'_'+k);
    const conf=cur?settings:(await get('chatSettings'))||{};
    const step=(Number(conf.autoSendInterval)||5)*6e4;
    if(!conf.autoSendEnabled)continue;
    let slots=Math.floor((to-from)/step);if(slots<1)continue;
    let off=[];try{off=JSON.parse(localStorage.getItem('disabledReplyItems')||'[]')}catch(e){}
    const groups=(cur?window.customReplyGroups:await get('customReplyGroups'))||[];
    groups.forEach(g=>{if(g.disabled)off=off.concat(g.items||[])});
    const pool=((cur?customReplies:await get('customReplies'))||[]).filter(t=>t&&!off.includes(t));
    if(!pool.length)continue;
    const made=[];
    for(let i=slots;i>0&&made.length<CAP;i--){ // 超过上限时保留最近的
      const at=to-(slots-i+1)*step+step*.5,n=1+ri(3);
      for(let k=n-1;k>=0&&made.length<CAP;k--)made.push({id:Date.now()+Math.random(),sender:conf.partnerName||'梦角',text:pool[ri(pool.length)],timestamp:new Date(Math.min(to,at+k*4000)),status:'received',favorited:false,note:null,replyTo:null,type:'normal'});
    }
    made.sort((a,b)=>a.timestamp-b.timestamp);total+=made.length;
    if(cur)made.forEach(m=>addMessage(m));
    else await localforage.setItem(APP_PREFIX+s.id+'_chatMessages',((await get('chatMessages'))||[]).concat(made));
  }
  return total;
}
function invites(gap){
  if(!settings.musicInviteEnabled||!window._dittoInviteTick)return;
  const n=Math.min(10,Math.floor(gap/(Math.max(1,Number(settings.musicInviteInterval)||30)*6e4)));
  for(let i=0;i<n;i++){settings.musicInviteLastAt=0;window._dittoInviteTick()}
}
setInterval(async()=>{
  if(busy||typeof SESSION_ID==='undefined'||!SESSION_ID||typeof settings==='undefined')return;
  if(++ready<8)return; // 等聊天资料载入完
  const now=Date.now();busy=true;
  try{
    if(last&&now-last>6e4){
      const count=await proactive(last,now);invites(now-last);
      if(count&&typeof showNotification==='function')showNotification('已补回离开期间的 '+count+' 条消息','info',4000);
    }
    last=now;localStorage.setItem(KEY,String(now));
  }catch(e){console.warn('[补进度]',e)}finally{busy=false}
},1000);
})();
