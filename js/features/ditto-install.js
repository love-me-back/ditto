/* 桌面App：把网站安装到桌面 */
(function(){
const home=document.getElementById('ditto-home-screen');if(!home)return;
const el=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e};
const ua=navigator.userAgent,ios=/iPhone|iPad|iPod/.test(ua)||(/Macintosh/.test(ua)&&navigator.maxTouchPoints>1);
const inApp=/MicroMessenger|Line\/|Instagram|FBAN|FBAV|xhsdiscover|Weibo|QQ\//i.test(ua);
const installed=()=>matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
addEventListener('appinstalled',()=>{window.dittoPrompt=null;if(navigator.storage&&navigator.storage.persist)navigator.storage.persist()});
window.dittoInstall=function(openData){
  home.querySelector('.ditto-page')?.remove();
  const page=el('div','ditto-page'),head=el('div','ditto-page-head'),body=el('div','ditto-page-body ditto-install');
  const sq=(label,ic)=>{const b=el('button','dt-sq');b.setAttribute('aria-label',label);b.append(el('i','fas fa-'+ic));b.onclick=()=>page.remove();return b};
  const t=el('strong');t.append(el('i','fas fa-mobile-screen'),el('span','','桌面App'));head.append(sq('返回','arrow-left'),t,sq('关闭','xmark'));
  const img=el('img');img.src='icons/icon-192.png';img.alt='应用图标';
  const go=el('button','ditto-install-go'),note=el('div','ditto-install-note');note.setAttribute('role','status');
  const say=(title,steps)=>{note.className='ditto-install-note dt-card';note.replaceChildren(el('b','',title),...steps.map((s,i)=>el('p','',(i+1)+'. '+s)))};
  const paint=()=>{go.disabled=installed();go.textContent=installed()?'已在桌面App中打开':ios?'添加到主画面（查看步骤）':'安装到桌面'};
  go.onclick=async()=>{
    const e=window.dittoPrompt;
    if(e){window.dittoPrompt=null;e.prompt();const r=await e.userChoice;say(r.outcome==='accepted'?'正在安装，请到桌面查看':'已取消安装，刷新页面后可再试',[]);return}
    if(inApp)say('当前是应用内浏览器，无法安装',[ios?'用 Safari 打开本网站':'用 Chrome 或 Edge 打开本网站','回到这里再点一次按钮']);
    else if(ios)say('iOS 不允许网页一键安装，请手动操作',['用 Safari 打开，点“分享”按钮','选择“添加到主屏幕”','点右上角“添加”']);
    else say('这个浏览器暂时无法一键安装',['如果已经安装过，请直接从桌面打开','打开浏览器菜单，找“安装应用”或“添加到主屏幕”','没有这个选项时，请改用 Chrome 或 Edge']);
  };
  const {section,tile}=window.dittoUI;
  const hero=el('div','dt-card dt-app'),mid=el('span','ditto-mid');mid.append(el('b','','Ditto'),el('small','','添加到桌面，像 App 一样打开'));hero.append(img,mid);body.append(hero,go,note);
  const warn=section(body,'安装前请先做全量备份','triangle-exclamation');warn.classList.add('dt-danger');warn.setAttribute('role','alert');
  warn.append(el('p','','资料只存在目前这个浏览器里。直接改用桌面App（尤其是 iOS）可能看不到原有的字卡和聊天记录，清除浏览器或删除图标也可能弄丢。'),el('p','','导出时请勾选全部项目（包括表情包），装好后在桌面App里导入，核对无误前不要删除旧资料。'));
  section(body,'备份与恢复','cloud-arrow-up').append(tile('layer-group','#4a90d9','前往数据管理备份','全量备份所有设置与数据',()=>{page.remove();openData()}));
  const status=section(body,'安装状态','circle-check');
  const line=(name)=>{const row=el('div','ditto-row ditto-state'),v=el('small','','检查中…');row.append(el('b','',name),v);status.append(row);return v};
  const secure=line('安全连接（HTTPS）'),offline=line('离线打开'),keep=line('资料防自动清理');
  secure.textContent=window.isSecureContext&&/^https?:/.test(location.protocol)?'已启用':'未启用，需放到 https 网址';
  if('serviceWorker' in navigator&&/^https?:/.test(location.protocol))navigator.serviceWorker.ready.then(()=>offline.textContent='已就绪');else offline.textContent='这里不支持';
  if(navigator.storage&&navigator.storage.persist)navigator.storage.persist().then(ok=>keep.textContent=ok?'浏览器已同意':'浏览器未同意，请定期备份');else keep.textContent='这里不支持';
  status.append(tile('rotate','#2bb58a','检查更新','联网时打开即为最新版',async()=>{
    const reg=navigator.serviceWorker&&await navigator.serviceWorker.getRegistration();if(!reg||!navigator.onLine)return say('现在无法检查，请联网后再试',[]);
    try{await reg.update();location.reload()}catch(e){say('检查失败，请稍后再试',[])}}));
  paint();page.append(head,body);home.append(page);
};
})();
