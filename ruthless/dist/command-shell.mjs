const rail=document.querySelector('.rail'),header=document.querySelector('.workspace>header');
if(rail&&header){
  rail.id='command-navigation';
  const toggle=document.createElement('button');toggle.id='command-menu';toggle.textContent='Navigation';toggle.setAttribute('aria-controls',rail.id);toggle.setAttribute('aria-expanded','false');header.prepend(toggle);
  const mobile=matchMedia('(max-width:800px)');
  let navOpener=null;
  function navigation(open){const was=document.body.classList.contains('nav-open');toggle.setAttribute('aria-expanded',String(open));document.body.classList.toggle('nav-open',open);rail.inert=mobile.matches&&!open;if(!open&&was&&navOpener?.isConnected){navOpener.focus();navOpener=null;}}
  navigation(false);mobile.addEventListener('change',()=>navigation(false));
  toggle.addEventListener('click',()=>{const open=toggle.getAttribute('aria-expanded')!=='true';if(open)navOpener=document.activeElement;navigation(open);if(open)rail.querySelector('button,a')?.focus();});
  const railClose=document.createElement('button');railClose.className='command-rail-close';railClose.textContent='Close navigation';railClose.addEventListener('click',()=>{navigation(false);toggle.focus();});rail.prepend(railClose);
  const insignia=document.createElement('button');insignia.className='command-insignia';insignia.textContent='View RUTHLESS insignia';rail.querySelector('.rail-bottom')?.append(insignia);
  const brandDialog=document.createElement('dialog');brandDialog.id='brand-insignia';brandDialog.setAttribute('aria-label','RUTHLESS Divine Sovereign insignia');brandDialog.innerHTML='<button class="insignia-close" aria-label="Close insignia">Close</button><img src="assets/ruthless-divine-sovereign-v3.png" width="1024" height="1536" loading="lazy" alt="RUTHLESS emblem: an engraved goddess covering her eyes with both hands, two wings, two bowing guardians, and an R monogram." />';document.body.append(brandDialog);insignia.addEventListener('click',()=>brandDialog.showModal());brandDialog.querySelector('button').addEventListener('click',()=>brandDialog.close());brandDialog.addEventListener('close',()=>{if(insignia.isConnected)insignia.focus();});
  const deskBadge=document.createElement('span');deskBadge.className='hud-desk-tag';deskBadge.textContent='INDIA DESK';header.append(deskBadge);
  const nightBtn=document.createElement('button');nightBtn.id='command-night';nightBtn.type='button';nightBtn.textContent='Night Ops';nightBtn.title='Toggle Night Ops low-light phosphor palette';
  function applyNight(on){if(on)document.documentElement.dataset.night='true';else delete document.documentElement.dataset.night;nightBtn.setAttribute('aria-pressed',String(on));try{localStorage.setItem('ruthless.nightops.v1',String(on));}catch{}}
  let startNight=false;try{startNight=localStorage.getItem('ruthless.nightops.v1')==='true';}catch{}
  applyNight(startNight);
  nightBtn.addEventListener('click',()=>applyNight(!document.documentElement.hasAttribute('data-night')));
  header.append(nightBtn);
  if(document.fullscreenEnabled){
    const full=document.createElement('button');full.id='command-fullscreen';full.type='button';full.textContent='Full screen';
    const sync=()=>{const on=!!document.fullscreenElement;full.setAttribute('aria-pressed',String(on));full.title=on?'Leave full screen (Esc)':'Full screen';};
    sync();document.addEventListener('fullscreenchange',sync);
    full.addEventListener('click',()=>{(document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()).catch(()=>{});});
    header.append(full);
  }
  const launch=document.createElement('button');launch.id='command-search';launch.innerHTML='<span>Jump to workspace</span><kbd>Ctrl K</kbd>';header.append(launch);
  function syncView(){const active=rail.querySelector('.nav.active');document.body.dataset.activeView=active?.dataset.view||'';}
  syncView();
  const observer=new MutationObserver(syncView);
  observer.observe(rail,{subtree:true,attributes:true,attributeFilter:['class']});
  const dialog=document.createElement('dialog');dialog.id='command-palette';dialog.setAttribute('aria-label','Jump to workspace');dialog.innerHTML='<div class="command-palette-heading"><h2>Navigate Ruthless</h2><button id="command-close" aria-label="Close navigation search">Esc</button></div><label for="command-query">Search workspaces and tools</label><input id="command-query" type="search" autocomplete="off" placeholder="Collection, media, assessments…"><div id="command-results"></div>';
  document.body.append(dialog);const query=dialog.querySelector('input'),results=dialog.querySelector('#command-results');
  const entries=[...rail.querySelectorAll('nav button,nav a')];
  let paletteOpener=null,paletteNavigated=false;
  function list(){results.replaceChildren();for(const original of entries.filter(e=>e.textContent.toLowerCase().includes(query.value.toLowerCase()))){const b=document.createElement('button');b.textContent=original.textContent.trim();b.addEventListener('click',()=>{paletteNavigated=true;dialog.close();original.click();});results.append(b);}if(!results.children.length)results.textContent='No workspace matches.';}
  function open(){paletteOpener=document.activeElement;paletteNavigated=false;list();dialog.showModal();query.focus();}
  dialog.addEventListener('close',()=>{if(!paletteNavigated&&paletteOpener instanceof HTMLElement&&paletteOpener.isConnected)paletteOpener.focus();paletteOpener=null;paletteNavigated=false;});
  launch.addEventListener('click',open);dialog.querySelector('#command-close').addEventListener('click',()=>dialog.close());query.addEventListener('input',list);
  query.addEventListener('keydown',e=>{if(e.key==='ArrowDown'){e.preventDefault();results.querySelector('button')?.focus();}if(e.key==='Enter'){e.preventDefault();results.querySelector('button')?.click();}});
  document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&!brandDialog.open){e.preventDefault();if(dialog.open)dialog.close();else open();}if(e.key==='Escape'){navigation(false);}});
  rail.addEventListener('click',e=>{if(e.target.closest('nav button,nav a'))navigation(false);});
  const labels=[['watch','COLLECT & OBSERVE'],['desk','ANALYZE & REVIEW'],['tasks','WORKFLOW & VALIDATION']];
  for(const [view,text] of labels){const anchor=rail.querySelector(`[data-view="${view}"]`);if(anchor){const label=document.createElement('p');label.className='nav-section';label.textContent=text;anchor.before(label);}}
}
