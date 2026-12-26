// ==================== SECURITE — échappement HTML (anti self-XSS) ====================
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
// JSON.parse d'un fichier importé (non fiable) : rejette __proto__/constructor/prototype
// pour éviter toute pollution de prototype via un fichier de sauvegarde trafiqué.
function safeJSONParse(s){
  return JSON.parse(s,function(k,v){
    if(k==='__proto__'||k==='constructor'||k==='prototype')return undefined;
    return v;
  });
}

// ==================== DATA ====================
const DEFAULT={
  prenom:'',angoisses:[],gratitudes:[],
  goals:[],
  routine:{water:0,repas:0,waterGoal:8},
  victories:0,
  timeline:[],
  moodLog:[],
  routineDoneToday:[],routineDoneDate:'',
  customRoutines:[],
  sosRespType:'4-7-8',
  sosPhrases:[],
  sosPhotos:[],
  sosContacts:[],
  traitements:[],
  nightMode:false
};
let data={...DEFAULT};

// ── IndexedDB helpers (persistance iOS renforcée) ────────────────────────
const IDB_NAME  = 'havenvi-db';
const IDB_STORE = 'kv';
const IDB_KEY   = 'abri-v4';
let _idb = null;

function _openIDB(){
  if(_idb) return Promise.resolve(_idb);
  return new Promise((resolve,reject)=>{
    try{
      const req=indexedDB.open(IDB_NAME,1);
      req.onupgradeneeded=e=>{ e.target.result.createObjectStore(IDB_STORE); };
      req.onsuccess=e=>{ _idb=e.target.result; resolve(_idb); };
      req.onerror=()=>reject(req.error);
    }catch(e){ reject(e); }
  });
}
function _idbSet(value){
  return _openIDB().then(db=>new Promise((resolve,reject)=>{
    const tx=db.transaction(IDB_STORE,'readwrite');
    const req=tx.objectStore(IDB_STORE).put(value,IDB_KEY);
    req.onsuccess=()=>resolve();
    req.onerror=()=>reject(req.error);
  }));
}
function _idbGet(){
  return _openIDB().then(db=>new Promise((resolve,reject)=>{
    const tx=db.transaction(IDB_STORE,'readonly');
    const req=tx.objectStore(IDB_STORE).get(IDB_KEY);
    req.onsuccess=()=>resolve(req.result||null);
    req.onerror=()=>reject(req.error);
  }));
}
function _idbDelete(){
  return _openIDB().then(db=>new Promise((resolve,reject)=>{
    const tx=db.transaction(IDB_STORE,'readwrite');
    const req=tx.objectStore(IDB_STORE).delete(IDB_KEY);
    req.onsuccess=()=>resolve();
    req.onerror=()=>reject(req.error);
  }));
}

// ── save() : debounce → chiffre → IDB (primaire) + localStorage (fallback) ──
let _saveTimer=null;

function save(){
  clearTimeout(_saveTimer);
  _saveTimer=setTimeout(_saveEncrypted, 400);
}

async function _saveEncrypted(){
  try{
    const pin=HavenviLock.getPin();
    if(!pin)return;
    const cipher=await HavenviCrypto.encrypt(JSON.stringify(data),pin);
    // Primaire : IndexedDB (résistant à l'éviction iOS)
    try{ await _idbSet(cipher); }catch(e){ console.warn('Havenvi IDB write error',e); }
    // Secondaire : localStorage (rétrocompat + fallback)
    try{ localStorage.setItem('abri-v4',cipher); }catch(e){ console.warn('Havenvi LS write error',e); }
  }catch(e){console.warn('Havenvi encrypt error',e);}
}

async function load(){
  try{
    const pin=HavenviLock.getPin();
    if(!pin)return;
    let raw=null;
    // 1. Lecture IndexedDB en priorité
    try{ raw=await _idbGet(); }catch(e){ console.warn('Havenvi IDB read error',e); }
    // 2. Fallback localStorage + migration automatique vers IDB
    if(!raw){
      raw=localStorage.getItem('abri-v4');
      if(raw){
        console.log('Havenvi: migration localStorage → IndexedDB');
        try{ await _idbSet(raw); }catch(e){ console.warn('Havenvi IDB migrate error',e); }
      }
    }
    if(raw){
      if(raw.startsWith('{')){
        // Migration données non chiffrées (très ancienne version)
        data={...DEFAULT,...JSON.parse(raw)};
        save();
        return;
      }
      const plain=await HavenviCrypto.decrypt(raw,pin);
      data={...DEFAULT,...JSON.parse(plain)};
      return;
    }
    // Pas de données — premier lancement
  }catch(e){console.warn('Havenvi load error',e);}
}

// ── Rappel d'export (tous les 7 jours) ───────────────────────────────────
function checkExportReminder(){
  try{
    const last=parseInt(localStorage.getItem('last-export-date')||'0');
    const daysSince=(Date.now()-last)/86400000;
    if(!last||daysSince>7){
      setTimeout(function(){
        showToast('💾 Pensez à exporter vos données pour les sauvegarder !');
      },3000);
    }
  }catch(e){}
}

// ==================== DATE ====================
function todayStr(){return new Date().toISOString().slice(0,10);}
function checkDailyReset(){
  const today=todayStr();
  if(data.routineDoneDate!==today){
    data.routineDoneDate=today;
    data.routineDoneToday=[];
    data.routine={...data.routine,water:0,repas:0};
    save();
  }
}

// ==================== TIMELINE / VICTORY ====================
function logAction(type,label,value=null){
  if(!data.timeline)data.timeline=[];
  data.timeline.unshift({date:new Date().toISOString(),type,label,value});
  if(data.timeline.length>3000)data.timeline=data.timeline.slice(0,3000);
}
function addVictory(n=1){
  data.victories=(data.victories||0)+n;
  save();
  const el=document.getElementById('victories-count');
  if(el)el.textContent=data.victories;
  const tile=document.querySelector('.stat-tile.victoires');
  if(tile){tile.style.transform='scale(1.1)';setTimeout(()=>tile.style.transform='',260);}
}

// ==================== TOAST ====================
function showToast(msg){
  let t=document.getElementById('abri-toast');
  if(!t){t=document.createElement('div');t.id='abri-toast';t.style.cssText='position:fixed;bottom:96px;left:50%;transform:translateX(-50%);background:#3A5032;color:white;padding:10px 18px;border-radius:24px;font-size:13px;font-family:"DM Sans",sans-serif;z-index:999;opacity:0;transition:opacity .3s;white-space:nowrap;pointer-events:none;max-width:90%;text-align:center';document.getElementById('app').appendChild(t);}
  t.textContent=msg;t.style.opacity='1';
  clearTimeout(t._t);t._t=setTimeout(()=>t.style.opacity='0',2600);
}

// ==================== AFFIRMATIONS ====================
const affirmations=['Vous avez surmonté chaque mauvaise journée jusqu\'ici.','Vos émotions sont valides. Vous n\'avez pas à les justifier.','Un petit pas aujourd\'hui vaut mieux que l\'immobilité.','Prendre soin de vous n\'est pas un luxe, c\'est une nécessité.','Vous faites de votre mieux avec ce que vous avez.','La tempête passe toujours. Tenez bon.','Vous méritez la douceur et la compassion.','Aujourd\'hui, juste aujourd\'hui, c\'est suffisant.','Chaque respiration est un nouveau départ.','Vous n\'êtes pas seul(e) dans ce que vous ressentez.','Votre valeur ne dépend pas de votre productivité.','Il est courageux de demander de l\'aide.'];
function refreshAffirmation(){document.getElementById('affirmation-text').textContent=affirmations[Math.floor(Math.random()*affirmations.length)];}

// ==================== PARAMS / NIGHT MODE ====================
function applyNight(on){
  if(on){
    document.documentElement.style.setProperty('--sand-bg','#0B1120');
    document.documentElement.style.setProperty('--sand-card','#111827');
    document.documentElement.style.setProperty('--sand-100','#1A2235');
    document.documentElement.style.setProperty('--sand-200','#243048');
    document.documentElement.style.setProperty('--sand-400','#3A4E6A');
    document.documentElement.style.setProperty('--white','#111827');
    document.documentElement.style.setProperty('--text-dark','#C8DCF0');
    document.documentElement.style.setProperty('--text-mid','#8AAAC8');
    document.documentElement.style.setProperty('--text-light','#5A7A9A');
    document.documentElement.style.setProperty('--text-lighter','#3A5A7A');
    document.documentElement.style.setProperty('--sage-100','#0F2218');
    document.documentElement.style.setProperty('--sage-200','#163222');
    document.documentElement.style.setProperty('--lav-light','#151028');
    document.documentElement.style.setProperty('--sand-600','#4A6888');
    document.body.style.background='#0B1120';
    const tm=document.getElementById('theme-meta');if(tm)tm.content='#0B1120';
  }else{
    document.documentElement.style.setProperty('--sand-bg','#F0EBE1');
    document.documentElement.style.setProperty('--sand-card','#FAF7F2');
    document.documentElement.style.setProperty('--sand-100','#EDE5D8');
    document.documentElement.style.setProperty('--sand-200','#DDD3C0');
    document.documentElement.style.setProperty('--sand-400','#B8A48A');
    document.documentElement.style.setProperty('--white','#FFFFFF');
    document.documentElement.style.setProperty('--text-dark','#2A2420');
    document.documentElement.style.setProperty('--text-mid','#5C5048');
    document.documentElement.style.setProperty('--text-light','#9C8C7C');
    document.documentElement.style.setProperty('--text-lighter','#B8ABA0');
    document.documentElement.style.setProperty('--sage-100','#D6E2D0');
    document.documentElement.style.setProperty('--sage-200','#BDD0B5');
    document.documentElement.style.setProperty('--lav-light','#EDE8F7');
    document.documentElement.style.setProperty('--sand-600','#8C7255');
    document.body.style.background='#F0EBE1';
    const tm=document.getElementById('theme-meta');if(tm)tm.content='#F0EBE1';
  }
}
function syncNightToggle(){
  const btn=document.getElementById('night-toggle');
  if(btn)btn.classList.toggle('on',nightMode);
}
function toggleNight(el){
  nightMode=!nightMode;
  el.classList.toggle('on',nightMode);
  data.nightMode=nightMode;save();
  applyNight(nightMode);
}

// ==================== INIT ====================
let nightMode=false;
let currentTab='tableau';
HavenviLock.init(async function(){
  await load(); checkDailyReset(); checkExportReminder();
  nightMode=data.nightMode||false;
  if(nightMode)applyNight(true);
  if(data.prenom){ showApp(); }
  else{ document.getElementById('screen-onboarding').classList.add('active'); }
});
document.getElementById('prenom-input').addEventListener('keydown',function(e){if(e.key==='Enter')continuer();});

function continuer(){
  const p=document.getElementById('prenom-input').value.trim();
  if(!p){document.getElementById('prenom-input').focus();return;}
  data.prenom=p;save();showApp();
}
function showApp(){
  document.getElementById('screen-onboarding').classList.remove('active');
  document.getElementById('nav').style.display='flex';
  refreshAffirmation();
  goTab('tableau');
}

// ==================== NAV ====================
function goTab(tab){
  document.querySelectorAll('.screen').forEach(s=>s.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(b=>b.classList.remove('active'));
  const s=document.getElementById('screen-'+tab);if(s){s.classList.add('active');s.scrollTop=0;}
  const n=document.getElementById('nav-'+tab);if(n)n.classList.add('active');
  currentTab=tab;
  if(tab==='tableau')renderTableau();
  if(tab==='stats'){updateGoalSelect();renderStats();}
  if(tab==='historique')renderHistorique();
  if(tab==='gratitude')renderGratitude();
  if(tab==='besoins')renderBesoins();
  if(tab==='params'){renderPhrases();renderPhotos();renderContacts();syncNightToggle();syncRespSelection();}
}

// ==================== TABLEAU ====================
function renderTableau(){
  document.getElementById('nom-affiche').textContent=data.prenom;
  document.getElementById('victories-count').textContent=data.victories||0;
  renderGoals();
  updateMoodDisplays();
  renderMoodTimeline();
}

function updateMoodDisplays(){
  const today=todayStr();
  const todayEmotions=(data.moodLog||[]).filter(m=>m.date.slice(0,10)===today&&m.type==='emotion');
  const todayEnergies=(data.moodLog||[]).filter(m=>m.date.slice(0,10)===today&&m.type==='energie');
  // Show last value or empty
  const eel=document.getElementById('emotion-today-display');
  const enel=document.getElementById('energie-today-display');
  const ebadge=document.getElementById('emotion-count-badge');
  const enbadge=document.getElementById('energie-count-badge');
  if(todayEmotions.length>0){
    eel.textContent=todayEmotions[todayEmotions.length-1].value+'/10';
    if(todayEmotions.length>1){ebadge.textContent='×'+todayEmotions.length;ebadge.style.display='';}
    else{ebadge.style.display='none';}
  }else{eel.textContent='';ebadge.style.display='none';}
  if(todayEnergies.length>0){
    enel.textContent=todayEnergies[todayEnergies.length-1].value+'/10';
    if(todayEnergies.length>1){enbadge.textContent='×'+todayEnergies.length;enbadge.style.display='';}
    else{enbadge.style.display='none';}
  }else{enel.textContent='';enbadge.style.display='none';}
}

function renderMoodTimeline(){
  const today=todayStr();
  const entries=(data.moodLog||[]).filter(m=>m.date.slice(0,10)===today).reverse();
  const cont=document.getElementById('mood-entries');
  if(!entries.length){cont.innerHTML='<div class="mood-empty">Aucune saisie pour le moment</div>';return;}
  cont.innerHTML=entries.map(m=>`
    <div class="mood-entry">
      <div class="mood-entry-time">${new Date(m.date).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})}</div>
      <div class="mood-entry-type">${m.type==='emotion'?'🫀 Émotion':'⚡ Énergie'}</div>
      <div class="mood-entry-val">${m.value}/10</div>
    </div>`).join('');
}

// ==================== GOALS ====================
function renderGoals(){
  const active=(data.goals||[]).filter(g=>!g.target||g.count<g.target);
  const achieved=(data.goals||[]).filter(g=>g.target&&g.count>=g.target);
  document.getElementById('goals-grid').innerHTML=active.map(g=>{
    const i=data.goals.indexOf(g);
    return`<div class="goal-card">
      <div class="goal-actions"><button class="goal-action-btn" data-onclick="editGoal" data-args="[${i}]">✎</button><button class="goal-action-btn" data-onclick="removeGoal" data-args="[${i}]">✕</button></div>
      <div class="goal-name">${esc(g.name)}</div>
      <div class="goal-count">${g.count}${g.target?'<span style="font-size:12px;color:var(--text-lighter)"> /'+g.target+'</span>':''}</div>
      <button class="goal-add" data-onclick="incrementGoal" data-args="[${i}]">+</button>
    </div>`;
  }).join('');
  const sec=document.getElementById('achieved-section'),ag=document.getElementById('achieved-grid');
  if(achieved.length){
    sec.style.display='';
    ag.innerHTML=achieved.map(g=>{const i=data.goals.indexOf(g);return`<div class="goal-card achieved"><div class="goal-achieved-badge">🏆</div><div class="goal-actions"><button class="goal-action-btn" data-onclick="removeGoal" data-args="[${i}]">✕</button></div><div class="goal-name" style="padding-left:19px">${esc(g.name)}</div><div class="goal-count">${g.count}<span style="font-size:12px;color:#C49A0A"> /${g.target}</span></div><div style="font-size:10px;color:#C49A0A;font-weight:500">Complété ✓</div></div>`;}).join('');
  }else sec.style.display='none';
}
function incrementGoal(i){
  data.goals[i].count++;
  const g=data.goals[i];
  logAction('goal',`🎯 ${g.name}`,g.count);
  addVictory(1);
  if(g.target&&g.count===g.target){save();renderGoals();showToast('🏆 Objectif atteint ! Bravo !');}
  else{save();renderGoals();}
  updateGoalSelect();
}
function removeGoal(i){if(confirm('Supprimer cet objectif ?')){data.goals.splice(i,1);save();renderGoals();updateGoalSelect();}}
function editGoal(i){const g=data.goals[i];document.getElementById('goal-name').value=g.name;document.getElementById('goal-target').value=g.target||'';document.getElementById('goal-modal').dataset.editIdx=i;openModal('goal-modal');}
function openGoalModal(){document.getElementById('goal-name').value='';document.getElementById('goal-target').value='';delete document.getElementById('goal-modal').dataset.editIdx;openModal('goal-modal');}
function saveGoal(){
  const name=document.getElementById('goal-name').value.trim();
  const target=parseInt(document.getElementById('goal-target').value)||null;
  if(!name)return;
  const m=document.getElementById('goal-modal');const idx=m.dataset.editIdx;
  if(idx!==undefined)data.goals[idx]={...data.goals[idx],name,target};
  else data.goals.push({name,count:0,target});
  save();closeModal('goal-modal');renderGoals();updateGoalSelect();
}

// ==================== POSITIVE → GRATITUDE ====================
function sendPositiveToGratitude(){
  const val=document.getElementById('positive-today').value.trim();
  if(!val)return;
  if(!data.gratitudes)data.gratitudes=[];
  data.gratitudes.unshift({date:new Date().toISOString(),text:val,fromPositive:true});
  logAction('gratitude','✨ Pensée positive');
  addVictory(1);save();
  document.getElementById('positive-today').value='';
  showToast('✨ Envoyé dans Gratitude ! +1 victoire');
  if(currentTab==='gratitude')renderGratitude();
}

// ==================== BESOINS ====================
let hygieneCollapsed=true;
let routineSectionPick='hygiene';

function renderBesoins(){
  const container=document.getElementById('hygiene-items');
  renderCustomRoutines();
  // Re-apply done state for today (greyed, not hidden)
  const today=todayStr();
  const allItems=[
    ...container.querySelectorAll('.routine-item'),
    ...document.getElementById('env-items').querySelectorAll('.routine-item')
  ];
  allItems.forEach(el=>{
    if(data.routineDoneDate===today && (data.routineDoneToday||[]).includes(el.dataset.name)){
      el.querySelector('.routine-check').classList.add('done');
      el.style.opacity='0.45';
      el.style.pointerEvents='none';
    } else {
      el.querySelector('.routine-check').classList.remove('done');
      el.style.opacity='';
      el.style.pointerEvents='';
    }
  });
  document.getElementById('water-val').textContent=data.routine.water||0;
  document.getElementById('repas-val').textContent=data.routine.repas||0;
  document.getElementById('water-goal-input').value=data.routine.waterGoal||8;
  updateCounterUI();
  updateHygieneToggle();
  updateEnvScroll();
}

function renderCustomRoutines(){
  // Remove previously rendered custom items before re-rendering
  document.querySelectorAll('.routine-item[data-custom="1"]').forEach(e=>e.remove());
  (data.customRoutines||[]).forEach(r=>{
    const container=document.getElementById(r.section==='hygiene'?'hygiene-items':'env-items');
    if(!container)return;
    const item=document.createElement('div');
    item.className='routine-item';item.dataset.name=r.name;item.dataset.custom='1';
    item.style.display='flex';item.style.alignItems='center';item.style.justifyContent='space-between';
    const section=r.section;
    item.innerHTML=`<span data-onclick="toggleRoutineItem" data-self="parent" style="flex:1;cursor:pointer">${esc(r.name)}</span>
      <div class="routine-check" data-onclick="toggleRoutineItem" data-self="parent" style="cursor:pointer"></div>
      <button class="routine-del-btn" data-onclick="deleteRoutineItem" data-args="${esc(JSON.stringify([r.name, section]))}" title="Supprimer">✕</button>`;
    container.appendChild(item);
  });
}

function toggleRoutineItem(el){
  const check=el.querySelector('.routine-check');
  if(check.classList.contains('done'))return; // already done today
  check.classList.add('done');
  // Style as completed but keep visible
  el.style.opacity='0.45';
  el.style.pointerEvents='none';
  const name=el.dataset.name||'Tâche';
  if(!data.routineDoneToday)data.routineDoneToday=[];
  if(!data.routineDoneToday.includes(name)){
    data.routineDoneToday.push(name);
    logAction('routine',`✓ ${name}`);
    addVictory(1);
    showToast(`✓ ${name} accompli ! +1 victoire`);
    save();
  }
  updateHygieneToggle();
  updateEnvScroll();
}

function updateHygieneToggle(){
  const c=document.getElementById('hygiene-items');if(!c)return;
  const total=[...c.querySelectorAll('.routine-item')];
  const btn=document.getElementById('hygiene-toggle');
  if(total.length<=2){btn.style.display='none';c.classList.remove('collapsed');}
  else{btn.style.display='';updateHygieneCollapseState();}
}
function toggleHygieneCollapse(){hygieneCollapsed=!hygieneCollapsed;updateHygieneCollapseState();}
function updateHygieneCollapseState(){
  const c=document.getElementById('hygiene-items'),btn=document.getElementById('hygiene-toggle');if(!c)return;
  c.classList.toggle('collapsed',hygieneCollapsed);
  btn.textContent=hygieneCollapsed?'Voir tout ▾':'Réduire ▴';
}
function addHygieneItem(){openRoutineModal('hygiene');}

function updateWaterGoal(val){data.routine.waterGoal=Math.max(1,Math.min(20,parseInt(val)||8));save();updateCounterUI();}
// updateCounter défini plus bas
function updateCounterUI(){
  const w=data.routine.water||0,wg=data.routine.waterGoal||8,r=data.routine.repas||0;
  document.getElementById('water-val').textContent=w;
  document.getElementById('repas-val').textContent=r;
  document.getElementById('water-sub').textContent=`${w} / ${wg}`;
  document.getElementById('repas-sub').textContent=`${r} / 3`;
  document.getElementById('water-progress').style.width=Math.min(100,Math.round(w/wg*100))+'%';
  document.getElementById('repas-progress').style.width=Math.min(100,Math.round(r/3*100))+'%';
}
function updateEnvScroll(){
  const c=document.getElementById('env-items');if(!c)return;
  const total=[...c.querySelectorAll('.routine-item')];
  c.classList.toggle('expanded',total.length>2);
}

// ROUTINE MODAL
function openRoutineModal(preSection){
  routineSectionPick=preSection||'hygiene';
  document.getElementById('routine-name-input').value='';
  document.querySelectorAll('.section-pick-btn').forEach(b=>b.classList.remove('selected'));
  document.getElementById('pick-'+routineSectionPick).classList.add('selected');
  openModal('routine-modal');
  setTimeout(()=>document.getElementById('routine-name-input').focus(),300);
}
function pickSection(sec){
  routineSectionPick=sec;
  document.querySelectorAll('.section-pick-btn').forEach(b=>b.classList.remove('selected'));
  document.getElementById('pick-'+sec).classList.add('selected');
}
function saveRoutineModal(){
  const name=document.getElementById('routine-name-input').value.trim();
  if(!name)return;
  if(!data.customRoutines)data.customRoutines=[];
  data.customRoutines.push({name,section:routineSectionPick});
  save();closeModal('routine-modal');
  const container=document.getElementById(routineSectionPick==='hygiene'?'hygiene-items':'env-items');
  if(container){
    const item=document.createElement('div');
    item.className='routine-item';item.dataset.name=name;item.dataset.custom='1';
    item.onclick=function(){toggleRoutineItem(this);};
    item.innerHTML=esc(name)+' <div class="routine-check"></div>';
    // Apply done state if already done today
    const today=todayStr();
    if(data.routineDoneDate===today&&(data.routineDoneToday||[]).includes(name)){
      item.querySelector('.routine-check').classList.add('done');
      item.style.opacity='0.45';item.style.pointerEvents='none';
    }
    container.appendChild(item);
    updateHygieneToggle();updateEnvScroll();
  }
  showToast(`✓ "${name}" ajouté à ${routineSectionPick==='hygiene'?'Hygiène':'Environnement'}`);
}

// ==================== ANGOISSE ====================
function openAngoisse(){
  document.getElementById('modal-time').textContent=new Date().toLocaleString('fr-FR',{weekday:'long',hour:'2-digit',minute:'2-digit'});
  document.getElementById('intensity-slider').value=6;
  document.getElementById('intensity-display').textContent='6';
  document.getElementById('angoisse-note').value='';
  document.querySelectorAll('#angoisse-modal .chip').forEach(c=>c.classList.remove('selected'));
  openModal('angoisse-modal');
}
function toggleChip(el){el.classList.toggle('selected');}
function saveAngoisse(){
  const intensity=parseInt(document.getElementById('intensity-slider').value);
  const note=document.getElementById('angoisse-note').value.trim();
  const triggers=[...document.querySelectorAll('#trigger-chips .chip.selected')].map(c=>c.textContent);
  const symptoms=[...document.querySelectorAll('#symptom-chips .chip.selected')].map(c=>c.textContent);
  if(!data.angoisses)data.angoisses=[];
  data.angoisses.unshift({date:new Date().toISOString(),intensity,note,triggers,symptoms});
  const label=`😰 Angoisse intensité ${intensity}${triggers.length?' · '+triggers.join(', '):''}`;
  logAction('angoisse',label,intensity);
  save();closeModal('angoisse-modal');
  showToast('Episode enregistré');
}

// ==================== GRATITUDE ====================
function openGratitudeModal(){document.getElementById('gratitude-text').value='';openModal('gratitude-modal');}
function saveGratitude(){
  const text=document.getElementById('gratitude-text').value.trim();if(!text)return;
  if(!data.gratitudes)data.gratitudes=[];
  data.gratitudes.unshift({date:new Date().toISOString(),text});
  logAction('gratitude','✦ Gratitude notée');
  addVictory(1);save();closeModal('gratitude-modal');
  showToast('✦ Gratitude enregistrée ! +1 victoire');
  renderGratitude();
}
function renderGratitude(){
  const cont=document.getElementById('gratitude-content');
  if(!data.gratitudes||!data.gratitudes.length){
    cont.innerHTML='<div class="gratitude-empty"><div class="gratitude-empty-icon">✦</div><div class="gratitude-empty-title">Aucune gratitude enregistrée</div><div class="gratitude-empty-sub">Commencez à noter vos petits bonheurs quotidiens</div></div>';return;
  }
  cont.innerHTML='<div class="gratitude-list">'+data.gratitudes.map(g=>`
    <div class="gratitude-item${g.fromPositive?' from-positive':''}">
      <div class="gratitude-date">${new Date(g.date).toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'})}</div>
      <div class="gratitude-text">${esc(g.text)}</div>
      ${g.fromPositive?'<div class="gratitude-tag">✨ Depuis "Une chose positive"</div>':''}
    </div>`).join('')+'</div>';
}

// ==================== SLIDER — multi par jour ====================
let currentSliderType=null;
const emotionEmojis=['😔','😟','😕','😐','🙂','😊','😌','😄','🤩','⚡','🌟'];
const energieEmojis=['💤','😴','🥱','😑','😐','🙂','💪','⚡','🔥','💥','✨'];
function openSliderModal(type){
  currentSliderType=type;
  // Default to 5, or last logged value today
  const today=todayStr();
  const todayEntries=(data.moodLog||[]).filter(m=>m.date.slice(0,10)===today&&m.type===type);
  const cur=todayEntries.length?todayEntries[todayEntries.length-1].value:5;
  document.getElementById('slider-input').value=cur;
  document.getElementById('slider-modal-title').textContent=type==='emotion'?'État émotionnel':'Énergie du jour';
  document.getElementById('slider-modal-sub').textContent=type==='emotion'?'Comment vous sentez-vous en ce moment ?':'Quel est votre niveau d\'énergie maintenant ?';
  updateSliderDisplay();openModal('slider-modal');
}
function updateSliderDisplay(){
  const v=parseInt(document.getElementById('slider-input').value);
  document.getElementById('slider-big-val').textContent=v;
  const emojis=currentSliderType==='energie'?energieEmojis:emotionEmojis;
  document.getElementById('slider-emoji').textContent=emojis[v]||'😐';
}
function saveSlider(){
  const v=parseInt(document.getElementById('slider-input').value);
  if(!data.moodLog)data.moodLog=[];
  // Push a new entry each time (multi per day)
  data.moodLog.push({date:new Date().toISOString(),type:currentSliderType,value:v});
  const label=currentSliderType==='emotion'?`🫀 État émotionnel : ${v}/10`:`⚡ Énergie : ${v}/10`;
  logAction(currentSliderType,label,v);
  addVictory(1);save();closeModal('slider-modal');
  updateMoodDisplays();renderMoodTimeline();
  showToast(label+' enregistré ! +1 victoire');
}

// ==================== STATS ====================
let statPeriod='7j';
function setStatPeriod(el,p){document.querySelectorAll('.stats-period-tabs .stats-tab').forEach(t=>t.classList.remove('active'));el.classList.add('active');statPeriod=p;renderStats();}
function updateGoalSelect(){
  const sel=document.getElementById('goal-select');if(!sel)return;
  const cur=sel.value;
  sel.innerHTML='<option value="all">Toutes les actions</option>'+
    (data.goals||[]).map((g,i)=>`<option value="goal_${i}">${esc(g.name)}</option>`).join('')+
    '<option value="routine">Routines</option><option value="gratitude">Gratitudes</option>'+
    '<option value="souffle">Exercices souffle</option><option value="brainfog">Brain Fog</option><option value="angoisse">Épisodes angoisse</option>';
  if([...sel.options].some(o=>o.value===cur))sel.value=cur;
}
function getDays(){return statPeriod==='7j'?7:statPeriod==='30j'?30:90;}
function getDateRange(n){const a=[];for(let i=n-1;i>=0;i--){const d=new Date();d.setDate(d.getDate()-i);a.push(d.toISOString().slice(0,10));}return a;}

function renderStats(){
  updateGoalSelect();
  const days=getDays(),cutoff=new Date();cutoff.setDate(cutoff.getDate()-days);
  const fa=(data.angoisses||[]).filter(a=>new Date(a.date)>cutoff);
  document.getElementById('stat-episodes').textContent=fa.length;
  document.getElementById('stat-avg').textContent=fa.length?(fa.reduce((s,a)=>s+a.intensity,0)/fa.length).toFixed(1):'—';
  document.getElementById('stat-victories').textContent=(data.timeline||[]).filter(t=>new Date(t.date)>cutoff&&t.type!=='angoisse').length;
  document.getElementById('stat-gratitudes').textContent=(data.gratitudes||[]).filter(g=>new Date(g.date)>cutoff).length;
  renderGoalChart(days,cutoff);
  renderMoodChart('emotion',days);
  renderMoodChart('energie',days);
  // Triggers
  const at={};fa.forEach(a=>(a.triggers||[]).forEach(t=>{at[t]=(at[t]||0)+1;}));
  const tot=Object.values(at).reduce((s,v)=>s+v,0)||1;
  const sorted=Object.entries(at).sort((a,b)=>b[1]-a[1]).slice(0,6);
  document.getElementById('triggers-list').innerHTML=sorted.length?sorted.map(([t,c])=>`
    <div class="trigger-row"><div class="trigger-name">${esc(t)}</div><div class="trigger-track"><div class="trigger-fill" style="width:${Math.round(c/tot*100)}%"></div></div><div class="trigger-pct">${Math.round(c/tot*100)}%</div></div>`).join(''):'<div style="font-size:13px;color:var(--text-lighter);padding:8px 0">Aucune donnée pour cette période</div>';
}

function renderGoalChart(days,cutoff){
  const canvas=document.getElementById('goal-chart');if(!canvas)return;
  const ctx=canvas.getContext('2d');
  const W=canvas.offsetWidth||320,H=140;
  canvas.width=W*2;canvas.height=H*2;ctx.scale(2,2);ctx.clearRect(0,0,W,H);
  const dates=getDateRange(days);
  const sel=document.getElementById('goal-select').value;
  let title='Toutes les actions par jour',counts;
  if(sel==='all'){title='Toutes les actions par jour';counts=dates.map(d=>(data.timeline||[]).filter(t=>t.date.slice(0,10)===d).length);}
  else if(sel.startsWith('goal_')){const gi=parseInt(sel.replace('goal_',''));const gn=data.goals[gi]?.name||'';title=`${gn} — par jour`;counts=dates.map(d=>(data.timeline||[]).filter(t=>t.date.slice(0,10)===d&&t.type==='goal'&&t.label.includes(gn)).length);}
  else{const labels={routine:'Routines',gratitude:'Gratitudes',souffle:'Exercices souffle',brainfog:'Brain Fog',angoisse:'Épisodes angoisse'};title=labels[sel]||sel;counts=dates.map(d=>(data.timeline||[]).filter(t=>t.date.slice(0,10)===d&&t.type===sel).length);}
  document.getElementById('goal-chart-title').textContent=title;
  drawBar(ctx,W,H,dates,counts,'#7FA872','tooltip-goal',canvas);
}

function drawBar(ctx,W,H,dates,counts,color,tipId,canvas){
  const max=Math.max(...counts,1);
  const P={l:26,r:6,t:8,b:22};const cW=W-P.l-P.r,cH=H-P.t-P.b;
  const bW=Math.max(2,cW/dates.length-2);
  ctx.strokeStyle='#EDE5D8';ctx.lineWidth=.8;
  for(let i=0;i<=4;i++){const y=P.t+cH-i*(cH/4);ctx.beginPath();ctx.moveTo(P.l,y);ctx.lineTo(P.l+cW,y);ctx.stroke();ctx.fillStyle='#9C8C7C';ctx.font='8px sans-serif';ctx.textAlign='right';ctx.fillText(Math.round(i*(max/4)),P.l-3,y+3);}
  const step=Math.max(1,Math.ceil(dates.length/7));
  counts.forEach((c,i)=>{
    const x=P.l+i*(cW/dates.length)+(cW/dates.length-bW)/2;
    const bH=c>0?(c/max)*cH:1;
    ctx.fillStyle=c>0?color:'#EDE5D8';
    ctx.beginPath();if(ctx.roundRect)ctx.roundRect(x,P.t+cH-bH,bW,bH,2);else ctx.rect(x,P.t+cH-bH,bW,bH);ctx.fill();
    if(i%step===0||i===dates.length-1){const d=new Date(dates[i]+'T12:00:00');ctx.fillStyle='#9C8C7C';ctx.font='8px sans-serif';ctx.textAlign='center';ctx.fillText(d.toLocaleDateString('fr-FR',{day:'numeric',month:'numeric'}),x+bW/2,H-4);}
  });
  const tipEl=document.getElementById(tipId);
  canvas.onclick=e=>{const r=canvas.getBoundingClientRect();const mx=(e.clientX-r.left)*(W/r.width);const idx=Math.floor((mx-P.l)/(cW/dates.length));if(idx>=0&&idx<dates.length&&tipEl){tipEl.textContent=`${dates[idx]} : ${counts[idx]}`;tipEl.style.left=Math.min(e.clientX-r.left,r.width-100)+'px';tipEl.style.opacity='1';clearTimeout(tipEl._t);tipEl._t=setTimeout(()=>tipEl.style.opacity='0',2200);}};
}

function renderMoodChart(type,days){
  const canvas=document.getElementById(type+'-chart');if(!canvas)return;
  const ctx=canvas.getContext('2d');
  const W=canvas.offsetWidth||320,H=130;
  canvas.width=W*2;canvas.height=H*2;ctx.scale(2,2);ctx.clearRect(0,0,W,H);
  const dates=getDateRange(days),color=type==='emotion'?'#D4A24C':'#D4785A';
  const P={l:22,r:6,t:8,b:22};const cW=W-P.l-P.r,cH=H-P.t-P.b;
  ctx.strokeStyle='#EDE5D8';ctx.lineWidth=.8;
  for(let i=0;i<=5;i++){const val=i*2,y=P.t+cH-(val/10)*cH;ctx.beginPath();ctx.moveTo(P.l,y);ctx.lineTo(P.l+cW,y);ctx.stroke();ctx.fillStyle='#9C8C7C';ctx.font='8px sans-serif';ctx.textAlign='right';ctx.fillText(val,P.l-3,y+3);}
  const step=Math.max(1,Math.ceil(dates.length/7));
  dates.forEach((d,i)=>{if(i%step===0||i===dates.length-1){const dd=new Date(d+'T12:00:00');ctx.fillStyle='#9C8C7C';ctx.font='8px sans-serif';ctx.textAlign='center';ctx.fillText(dd.toLocaleDateString('fr-FR',{day:'numeric',month:'numeric'}),P.l+(i/(dates.length-1||1))*cW,H-4);}});
  // All mood log entries (multiple per day) — plot each as a dot
  const pts=[];
  (data.moodLog||[]).filter(m=>m.type===type).forEach(m=>{
    const d=m.date.slice(0,10);const idx=dates.indexOf(d);if(idx<0)return;
    const x=P.l+(idx/(dates.length-1||1))*cW;
    const y=P.t+cH-(m.value/10)*cH;
    pts.push({x,y,val:m.value,date:d,time:new Date(m.date).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})});
  });
  // Sort by x for line
  const sorted=[...pts].sort((a,b)=>a.x-b.x);
  if(sorted.length>1){ctx.strokeStyle=color;ctx.lineWidth=1.2;ctx.beginPath();sorted.forEach((p,i)=>i===0?ctx.moveTo(p.x,p.y):ctx.lineTo(p.x,p.y));ctx.stroke();}
  pts.forEach(p=>{ctx.fillStyle=color;ctx.beginPath();ctx.arc(p.x,p.y,3.5,0,Math.PI*2);ctx.fill();ctx.fillStyle='white';ctx.beginPath();ctx.arc(p.x,p.y,1.5,0,Math.PI*2);ctx.fill();});
  if(!pts.length){ctx.fillStyle='#B8ABA0';ctx.font='11px sans-serif';ctx.textAlign='center';ctx.fillText('Aucune donnée pour cette période',W/2,H/2);}
  const tipEl=document.getElementById('tooltip-'+type);
  canvas.onclick=e=>{const r=canvas.getBoundingClientRect();const mx=(e.clientX-r.left)*(W/r.width),my=(e.clientY-r.top)*(H/r.height);let cl=null,md=9999;pts.forEach(p=>{const d=Math.sqrt((p.x-mx)**2+(p.y-my)**2);if(d<md){md=d;cl=p;}});if(cl&&md<20&&tipEl){tipEl.textContent=`${cl.date} ${cl.time} : ${cl.val}/10`;tipEl.style.left=Math.min(e.clientX-r.left,r.width-120)+'px';tipEl.style.opacity='1';clearTimeout(tipEl._t);tipEl._t=setTimeout(()=>tipEl.style.opacity='0',2400);}};
}

// ==================== HISTORIQUE ====================
function renderHistorique(){
  const list=document.getElementById('history-list');
  const byDay={};
  (data.timeline||[]).forEach(t=>{const day=t.date.slice(0,10);if(!byDay[day])byDay[day]=[];byDay[day].push(t);});
  const days=Object.keys(byDay).sort((a,b)=>b.localeCompare(a));
  if(!days.length){list.innerHTML='<div class="history-empty">Aucune action enregistrée 🌿<br><small style="font-size:12px">Vos actions apparaîtront ici</small></div>';return;}
  const today=todayStr(),yesterday=new Date(Date.now()-86400000).toISOString().slice(0,10);
  const colors={goal:'#7FA872',routine:'#BDD0B5',gratitude:'#D4A24C',angoisse:'#D4785A',emotion:'#F5C060',energie:'#F5A070',brainfog:'#9B8EC4',souffle:'#7FA872',grounding:'#9B8EC4'};
  list.innerHTML=days.map((day,di)=>{
    const events=byDay[day];
    const label=day===today?'Aujourd\'hui':day===yesterday?'Hier':new Date(day+'T12:00:00').toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long'});
    const isOpen=di===0;
    return`<div class="history-day">
      <div class="history-day-header${isOpen?' open':''}" data-onclick="toggleDayAcc" data-self="el">
        <span class="history-day-label">${label}</span>
        <div style="display:flex;align-items:center;gap:5px"><span class="history-day-count">${events.length} action${events.length>1?'s':''}</span><span class="history-day-chevron">▾</span></div>
      </div>
      <div class="history-day-items${isOpen?' open':''}">
        ${events.map(e=>`<div class="history-action"><div class="history-action-dot" style="background:${colors[e.type]||'#9C8C7C'}"></div><div class="history-action-label">${esc(e.label)}</div><div class="history-action-time">${new Date(e.date).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})}</div></div>`).join('')}
      </div>
    </div>`;
  }).join('');
}
function toggleDayAcc(h){h.classList.toggle('open');h.nextElementSibling.classList.toggle('open');}

// ==================== MODALS ====================
function openModal(id){document.getElementById(id).classList.add('open');}
function closeModal(id){document.getElementById(id).classList.remove('open');}
document.querySelectorAll('.modal-overlay').forEach(m=>m.addEventListener('click',e=>{if(e.target===m)m.classList.remove('open');}));

// ==================== SOS / BREATHING ====================
let breathInterval=null,breathRunning=false;
const breathPhases=[{dur:4,name:'Inspiration',circle:'Inspirez',cls:'inhale'},{dur:7,name:'Rétention',circle:'Retenez',cls:''},{dur:8,name:'Expiration',circle:'Expirez',cls:'exhale'}];
function openSOS(){
  initGrounding();

  // Apply saved breath type to phases
  const type=data.sosRespType||'4-7-8';
  if(type==='carree'){
    breathPhases[0]={dur:4,name:'Inspiration',circle:'Inspirez',cls:'inhale'};
    breathPhases[1]={dur:4,name:'Rétention',circle:'Retenez',cls:''};
    breathPhases[2]={dur:4,name:'Expiration',circle:'Expirez',cls:'exhale'};
    // Add 4th pause phase handled via restart
    document.getElementById('bstep-0').querySelector('.step-lbl').textContent='Inspirez par le nez';
    document.getElementById('bstep-0').querySelector('.step-dur').textContent='4 sec';
    document.getElementById('bstep-1').querySelector('.step-lbl').textContent='Retenez';
    document.getElementById('bstep-1').querySelector('.step-dur').textContent='4 sec';
    document.getElementById('bstep-2').querySelector('.step-lbl').textContent='Expirez lentement';
    document.getElementById('bstep-2').querySelector('.step-dur').textContent='4 sec';
  } else {
    breathPhases[0]={dur:4,name:'Inspiration',circle:'Inspirez',cls:'inhale'};
    breathPhases[1]={dur:7,name:'Rétention',circle:'Retenez',cls:''};
    breathPhases[2]={dur:8,name:'Expiration',circle:'Expirez',cls:'exhale'};
    document.getElementById('bstep-0').querySelector('.step-lbl').textContent='Inspirez par le nez';
    document.getElementById('bstep-0').querySelector('.step-dur').textContent='4 sec';
    document.getElementById('bstep-1').querySelector('.step-lbl').textContent='Retenez doucement';
    document.getElementById('bstep-1').querySelector('.step-dur').textContent='7 sec';
    document.getElementById('bstep-2').querySelector('.step-lbl').textContent='Expirez lentement';
    document.getElementById('bstep-2').querySelector('.step-dur').textContent='8 sec';
  }
  // Reset UI state
  document.getElementById('breath-circle').textContent='Inspirez';
  document.getElementById('breath-circle').className='breath-circle-big';
  document.getElementById('breath-phase').textContent='Inspiration';
  document.getElementById('breath-count').textContent=breathPhases[0].dur+' secondes · cycle 1/3';
  document.querySelectorAll('.breath-step-row').forEach((r,i)=>r.classList.toggle('active-step',i===0));
  if(!breathRunning)document.getElementById('breath-btn').textContent='▶ Commencer l\'exercice';

  // Inject phrases (use first element only since IDs are now unique)
  const phrases=data.sosPhrases||[];
  const phraseSec=document.getElementById('sos-phrases-section');
  const phraseDisp=document.getElementById('sos-phrases-display');
  if(phrases.length){
    phraseSec.style.display='';
    phraseDisp.innerHTML=phrases.map(p=>`<div style="padding:10px 13px;background:var(--lav-light);border-radius:8px;font-size:14px;color:var(--text-dark);font-style:italic;line-height:1.5">"${esc(p)}"</div>`).join('');
  }else phraseSec.style.display='none';

  const photos=data.sosPhotos||[];
  const photoSec=document.getElementById('sos-photos-section');
  const photoDisp=document.getElementById('sos-photos-display');
  if(photos.length){
    photoSec.style.display='';
    photoDisp.innerHTML=photos.map(p=>`<div style="aspect-ratio:1;border-radius:8px;overflow:hidden"><img src="${p}" style="width:100%;height:100%;object-fit:cover"></div>`).join('');
  }else photoSec.style.display='none';

  const contacts=data.sosContacts||[];
  const contactSec=document.getElementById('sos-contacts-section');
  const contactDisp=document.getElementById('sos-contacts-display');
  if(contacts.length){
    contactSec.style.display='';
    contactDisp.innerHTML=contacts.map(c=>`<a href="tel:${esc(c.tel)}" style="display:flex;align-items:center;justify-content:space-between;padding:9px 12px;background:var(--sand-100);border-radius:8px;text-decoration:none"><div><div style="font-size:13px;font-weight:500;color:var(--text-dark)">${esc(c.name)}</div><div style="font-size:11px;color:var(--sage-600)">${esc(c.tel)}</div></div><span style="background:var(--sage-600);border-radius:20px;padding:5px 12px;color:white;font-size:12px">📞 Appeler</span></a>`).join('');
  }else contactSec.style.display='none';

  openModal('sos-modal');
}
function closeSOS(){if(breathRunning){clearInterval(breathInterval);breathRunning=false;document.getElementById('breath-btn').textContent='▶ Commencer l\'exercice';document.getElementById('breath-circle').className='breath-circle-big';}closeModal('sos-modal');}
function switchSOSTab(tab){
  document.getElementById('sos-breath-section').style.display=tab==='breath'?'':'none';
  document.getElementById('sos-ground-section').style.display=tab==='ground'?'':'none';
  document.getElementById('sos-tab-breath').style.background=tab==='breath'?'var(--sage-600)':'var(--sand-100)';
  document.getElementById('sos-tab-breath').style.color=tab==='breath'?'white':'var(--text-mid)';
  document.getElementById('sos-tab-ground').style.background=tab==='ground'?'var(--sage-600)':'var(--sand-100)';
  document.getElementById('sos-tab-ground').style.color=tab==='ground'?'white':'var(--text-mid)';
}
function toggleBreathing(){
  if(breathRunning){clearInterval(breathInterval);breathRunning=false;document.getElementById('breath-btn').textContent='▶ Commencer l\'exercice';document.getElementById('breath-circle').className='breath-circle-big';}
  else{breathRunning=true;runBreathPhase(0,1);document.getElementById('breath-btn').textContent='⏹ Arrêter';}
}
function runBreathPhase(pi,cycle){
  if(!breathRunning)return;
  const p=breathPhases[pi];
  document.getElementById('breath-circle').textContent=p.circle;
  document.getElementById('breath-circle').className='breath-circle-big '+(p.cls||'');
  document.getElementById('breath-phase').textContent=p.name;
  document.getElementById('breath-count').textContent=p.dur+' secondes · cycle '+cycle+'/3';
  document.querySelectorAll('.breath-step-row').forEach((r,i)=>r.classList.toggle('active-step',i===pi));
  let rem=p.dur;
  breathInterval=setInterval(()=>{
    rem--;document.getElementById('breath-count').textContent=rem+' secondes · cycle '+cycle+'/3';
    if(rem<=0){
      clearInterval(breathInterval);const npi=(pi+1)%3;const nc=npi===0?cycle+1:cycle;
      if(cycle>=3&&npi===0){
        breathRunning=false;
        document.getElementById('breath-btn').textContent='▶ Recommencer';
        document.getElementById('breath-phase').textContent='Terminé 🌿';
        document.getElementById('breath-circle').className='breath-circle-big';
        document.getElementById('breath-circle').textContent='🌿';
        logAction('souffle','🌿 Exercice de souffle 4-7-8 complété');
        addVictory(1);save();showToast('🌿 Exercice terminé ! +1 victoire');
      }else runBreathPhase(npi,nc);
    }
  },1000);
}

// GROUNDING 5-4-3-2-1
function initGrounding(){
  [[5,'g5'],[4,'g4'],[3,'g3'],[2,'g2'],[1,'g1']].forEach(([n,id])=>{
    const c=document.getElementById(id);c.innerHTML='';
    for(let i=0;i<n;i++){const inp=document.createElement('input');inp.className='grounding-input';inp.placeholder='…';inp.type='text';c.appendChild(inp);}
  });
}
function completeGrounding(){
  logAction('grounding','🌱 Ancrage sensoriel 5-4-3-2-1 complété');
  addVictory(1);save();showToast('🌱 Ancrage terminé ! +1 victoire');
  closeSOS();
}

// CRISE
const criseActions=['Posez vos pieds à plat sur le sol. Sentez leur poids.','Nommez 5 choses que vous voyez autour de vous.','Serrez fort vos poings 10 secondes, puis relâchez.','Respirez lentement : inspirez 4s, expirez 6s.','Buvez de l\'eau fraîche, lentement, gorgée par gorgée.','Appuyez vos mains sur une surface froide ou chaude.','Chantez ou fredonnez n\'importe quelle mélodie.','Dites votre nom à voix haute, puis où vous êtes.'];
function openCrise(){refreshCriseAction();openModal('crise-modal');}
function refreshCriseAction(){document.getElementById('crise-action').textContent=criseActions[Math.floor(Math.random()*criseActions.length)];}

// ==================== BRAIN FOG ====================
const microTasks=['Buvez un verre d\'eau. C\'est suffisant.','Ouvrez une fenêtre et respirez 3 fois.','Rangez un seul objet près de vous.','Envoyez un message à quelqu\'un que vous aimez.','Mettez vos chaussettes. Voilà, c\'est fait.','Posez votre téléphone 5 minutes.','Notez une chose dont vous êtes fier(e) aujourd\'hui.','Étirez vos bras au-dessus de la tête.','Faites 5 respirations profondes.','Buvez quelque chose de chaud.','Regardez par la fenêtre 2 minutes.','Pliez un t-shirt ou rangez 3 objets.'];
function openBrainFog(){newBrainFogTask();openModal('brainfog-modal');}
function newBrainFogTask(){document.getElementById('brainfog-task').textContent=microTasks[Math.floor(Math.random()*microTasks.length)];}
function completeBrainFog(){
  const task=document.getElementById('brainfog-task').textContent;
  logAction('brainfog',`🧠 Brain Fog : ${task.slice(0,50)}`);
  addVictory(1);save();showToast('🧠 Micro-tâche accomplie ! +1 victoire');closeModal('brainfog-modal');
}


function selectResp(el,type){
  document.querySelectorAll('.resp-option').forEach(o=>o.classList.remove('selected'));
  el.classList.add('selected');
  data.sosRespType=type;
  save();
  showToast('✓ Type de respiration enregistré');
}
function syncRespSelection(){
  const type=data.sosRespType||'4-7-8';
  document.querySelectorAll('.resp-option').forEach(o=>o.classList.remove('selected'));
  const map={'4-7-8':'resp-478','carree':'resp-carre','54321':'resp-54321'};
  const el=document.getElementById(map[type]);
  if(el)el.classList.add('selected');
}

// ==================== CUSTOM CHIPS ====================
function addCustomChip(containerId){
  const val=prompt('Nouveau déclencheur / symptôme :');
  if(!val||!val.trim())return;
  const container=document.getElementById(containerId);
  const addBtn=container.querySelector('.chip-add');
  const chip=document.createElement('button');
  chip.className='chip selected';
  chip.textContent=val.trim();
  chip.onclick=function(){toggleChip(this);};
  container.insertBefore(chip,addBtn);
}

// ==================== SOS KIT — PHRASES ====================
function renderPhrases(){
  const list=document.getElementById('phrases-list');
  if(!list)return;
  const phrases=data.sosPhrases||[];
  if(!phrases.length){list.innerHTML='<div style="font-size:12px;color:var(--text-lighter);padding:4px 0">Aucune phrase ajoutée</div>';return;}
  list.innerHTML=phrases.map((p,i)=>`
    <div style="display:flex;align-items:center;gap:8px;padding:8px 11px;background:var(--lav-light);border-radius:8px">
      <span style="flex:1;font-size:13px;color:var(--text-dark);font-style:italic">"${esc(p)}"</span>
      <button data-onclick="removePhrase" data-args="[${i}]" style="background:none;border:none;cursor:pointer;color:var(--text-lighter);font-size:14px;padding:0">✕</button>
    </div>`).join('');
}
function addPhrase(){
  const inp=document.getElementById('phrase-input');
  const val=inp.value.trim();if(!val)return;
  if(!data.sosPhrases)data.sosPhrases=[];
  data.sosPhrases.push(val);inp.value='';save();renderPhrases();
  showToast('💬 Phrase ajoutée au kit SOS');
}
function removePhrase(i){data.sosPhrases.splice(i,1);save();renderPhrases();}

// ==================== SOS KIT — PHOTOS ====================
function renderPhotos(){
  const grid=document.getElementById('photos-grid');
  if(!grid)return;
  const photos=data.sosPhotos||[];
  grid.innerHTML=photos.map((p,i)=>`
    <div style="position:relative;aspect-ratio:1;border-radius:8px;overflow:hidden">
      <img src="${p}" style="width:100%;height:100%;object-fit:cover">
      <button data-onclick="removePhoto" data-args="[${i}]" style="position:absolute;top:3px;right:3px;background:rgba(0,0,0,.5);border:none;border-radius:50%;width:20px;height:20px;color:white;font-size:11px;cursor:pointer;display:flex;align-items:center;justify-content:center">✕</button>
    </div>`).join('');
}
function addPhotos(input){
  const files=[...input.files];
  if(!data.sosPhotos)data.sosPhotos=[];
  let loaded=0;
  files.forEach(f=>{
    const reader=new FileReader();
    reader.onload=e=>{
      data.sosPhotos.push(e.target.result);loaded++;
      if(loaded===files.length){save();renderPhotos();showToast('🖼 Photo(s) ajoutée(s) au kit SOS');}
    };reader.readAsDataURL(f);
  });
  input.value='';
}
function removePhoto(i){data.sosPhotos.splice(i,1);save();renderPhotos();}

// ==================== SOS KIT — CONTACTS ====================
function renderContacts(){
  const list=document.getElementById('contacts-list');
  if(!list)return;
  const contacts=data.sosContacts||[];
  if(!contacts.length){list.innerHTML='<div style="font-size:12px;color:var(--text-lighter);padding:4px 0">Aucun contact ajouté</div>';return;}
  list.innerHTML=contacts.map((c,i)=>`
    <div style="display:flex;align-items:center;gap:8px;padding:8px 11px;background:var(--sand-100);border-radius:8px">
      <a href="tel:${esc(c.tel)}" style="flex:1;text-decoration:none">
        <div style="font-size:13px;font-weight:500;color:var(--text-dark)">${esc(c.name)}</div>
        <div style="font-size:11px;color:var(--sage-600)">${esc(c.tel)}</div>
      </a>
      <a href="tel:${esc(c.tel)}" style="background:var(--sage-600);border-radius:20px;padding:5px 11px;color:white;font-size:12px;text-decoration:none">Appeler</a>
      <button data-onclick="removeContact" data-args="[${i}]" style="background:none;border:none;cursor:pointer;color:var(--text-lighter);font-size:14px">✕</button>
    </div>`).join('');
}
function addContact(){
  const name=document.getElementById('contact-name-input').value.trim();
  const tel=document.getElementById('contact-tel-input').value.trim();
  if(!name||!tel)return;
  if(!data.sosContacts)data.sosContacts=[];
  data.sosContacts.push({name,tel});
  document.getElementById('contact-name-input').value='';
  document.getElementById('contact-tel-input').value='';
  save();renderContacts();showToast('📞 Contact ajouté au kit SOS');
}
function removeContact(i){data.sosContacts.splice(i,1);save();renderContacts();}
function exportData(){
  try{
    const json=JSON.stringify(data,null,2);
    const blob=new Blob([json],{type:'application/json'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url;
    a.download='abri-sauvegarde-'+todayStr()+'.json';
    document.body.appendChild(a);
    a.click();
    setTimeout(()=>{document.body.removeChild(a);URL.revokeObjectURL(url);},200);
    localStorage.setItem('last-export-date', Date.now().toString());
    showToast('✅ Données exportées avec succès');
  }catch(err){
    showToast('❌ Export échoué : '+err.message);
  }
}
function importData(){
  var inp=document.createElement('input');
  inp.type='file';
  inp.accept='.json';
  inp.onchange=function(e){
    var f=e.target.files[0];
    if(!f)return;
    var r=new FileReader();
    r.onload=function(ev){
      var raw=(ev.target.result||'').trim();
      var isJson=false;
      try{safeJSONParse(raw);isJson=true;}catch(x){}
      if(isJson){
        try{
          var imp=safeJSONParse(raw);
          data=Object.assign({},DEFAULT,imp);
          save();
          showToast('✅ Données importées !');
          setTimeout(function(){location.reload();},800);
        }catch(x){showToast('❌ Fichier invalide ou corrompu.');}
      }else{
        var pwd=prompt('🔒 Fichier chiffré détecté.\nEntrez le mot de passe du backup :');
        if(!pwd){showToast('⚠️ Import annulé.');return;}
        HavenviCrypto.decrypt(raw,pwd).then(function(plain){
          var imp=safeJSONParse(plain);
          data=Object.assign({},DEFAULT,imp);
          save();
          showToast('✅ Backup importé avec succès !');
          setTimeout(function(){location.reload();},800);
        }).catch(function(){showToast('❌ Mot de passe incorrect ou fichier corrompu.');});
      }
    };
    r.readAsText(f);
  };
  inp.click();
}
function exportDataChiffre(){
  var pwd=prompt('🔒 Choisissez un mot de passe pour chiffrer votre backup :');
  if(!pwd)return;
  var pwd2=prompt('🔒 Confirmez le mot de passe :');
  if(pwd!==pwd2){showToast('❌ Les mots de passe ne correspondent pas.');return;}
  HavenviCrypto.encrypt(JSON.stringify(data),pwd).then(function(cipher){
    var blob=new Blob([cipher],{type:'application/octet-stream'});
    var url=URL.createObjectURL(blob);
    var a=document.createElement('a');
    a.href=url;
    a.download='abri-backup-chiffre-'+todayStr()+'.json';
    document.body.appendChild(a);
    a.click();
    setTimeout(function(){document.body.removeChild(a);URL.revokeObjectURL(url);},200);
    localStorage.setItem('last-export-date', Date.now().toString());
    showToast('✅ Backup chiffré exporté !');
  }).catch(function(err){showToast('❌ Export échoué : '+err.message);});
}
function confirmDeleteData(){
  if(confirm('Supprimer définitivement TOUTES vos données ?\n\nCette action est irréversible. Pensez à exporter vos données avant.')){
    localStorage.removeItem('abri-v4');
    _idbDelete().catch(function(){});
    showToast('🗑 Données supprimées');
    setTimeout(()=>location.reload(), 800);
  }
}
function seDeconnecter(){
  if(confirm('Se déconnecter ?\n\nVos données restent sauvegardées sur cet appareil.')){
    data.prenom='';
    save();
    // Revenir à l'écran d'accueil sans rechargement complet
    document.querySelectorAll('.screen').forEach(s=>s.classList.remove('active'));
    document.getElementById('screen-onboarding').classList.add('active');
    document.getElementById('nav').style.display='none';
    document.getElementById('prenom-input').value='';
    applyNight(false);
    nightMode=false;
    data.nightMode=false;
    save();
  }
}

// Wire params buttons via JS
document.addEventListener('DOMContentLoaded',()=>{
  const del=document.getElementById('btn-delete-data');
  if(del)del.addEventListener('click',confirmDeleteData);
  const dec=document.getElementById('btn-deconnect');
  if(dec)dec.addEventListener('click',seDeconnecter);
});

// FAB supprimé — on utilise uniquement le bouton en haut du tableau

// ==================== REPAS MATIN/MIDI/SOIR ====================
function initRepasToggles(){
  if(!data.routine.repasJour) data.routine.repasJour={matin:false,midi:false,soir:false};
  ['matin','midi','soir'].forEach(m=>{
    const btn=document.getElementById('repas-'+m);
    if(btn)btn.classList.toggle('active',data.routine.repasJour[m]||false);
  });
}
function toggleRepas(moment){
  if(!data.routine.repasJour) data.routine.repasJour={matin:false,midi:false,soir:false};
  const wasDone=data.routine.repasJour[moment];
  data.routine.repasJour[moment]=!wasDone;
  const btn=document.getElementById('repas-'+moment);
  if(!wasDone){
    btn.classList.add('active');
    const labels={matin:'🌅 Petit-déjeuner',midi:'☀️ Déjeuner',soir:'🌙 Dîner'};
    logAction('routine',labels[moment]);addVictory(1);
    showToast(labels[moment]+' — +1 victoire');
  }else{
    btn.classList.remove('active');
    addVictory(-1);
    showToast('↩ Repas retiré — -1 victoire');
  }
  data.routine.repas=Object.values(data.routine.repasJour||{}).filter(Boolean).length;
  save();updateCounterUI();
}

// ==================== HYDRATATION -= VICTOIRE ====================
// Override updateCounter to handle water minus -> remove victory
function updateCounter(type,delta){
  if(type==='water'){
    const prev=data.routine.water||0;
    if(delta<0&&prev>0){
      data.routine.water=prev-1;
      addVictory(-1);
      showToast('💧 Verre retiré — -1 victoire');
    }else if(delta>0){
      data.routine.water=prev+1;
      logAction('routine','💧 Verre d\'eau');addVictory(1);
      showToast('💧 Verre d\'eau — +1 victoire');
    }
    save();updateCounterUI();
    return;
  }
  // Legacy for other types
  const prev=data.routine[type]||0;
  data.routine[type]=Math.max(0,prev+delta);
  if(delta>0){
    const label=type==='repas'?'🍽 Repas pris':'';
    if(label){logAction('routine',label);addVictory(1);showToast(label+' — +1 victoire');}
  }
  save();updateCounterUI();
}

// ==================== SUPPRIMER ROUTINE ITEM ====================
function deleteRoutineItem(name,section){
  if(!confirm(`Supprimer "${name}" ?`))return;
  // Remove from customRoutines if custom
  if(data.customRoutines){
    data.customRoutines=data.customRoutines.filter(r=>!(r.name===name&&r.section===section));
  }
  // Remove from routineDoneToday
  if(data.routineDoneToday){
    data.routineDoneToday=data.routineDoneToday.filter(n=>n!==name);
  }
  save();renderBesoins();showToast(`✓ "${name}" supprimé`);
}

// ==================== TRAITEMENTS ====================
function openTraitementModal(idx){
  if(idx!==undefined){
    const t=(data.traitements||[])[idx];
    document.getElementById('traitement-nom').value=t.nom||'';
    document.getElementById('traitement-dosage').value=t.dosage||'';
    document.getElementById('traitement-quantite').value=t.quantite||1;
    document.getElementById('traitement-periodicite').value=t.periodicite||'quotidien';
    document.getElementById('traitement-heure').value=t.heure||'';
    document.getElementById('traitement-modal').dataset.editIdx=idx;
  }else{
    document.getElementById('traitement-nom').value='';
    document.getElementById('traitement-dosage').value='';
    document.getElementById('traitement-quantite').value=1;
    document.getElementById('traitement-periodicite').value='quotidien';
    document.getElementById('traitement-heure').value='';
    delete document.getElementById('traitement-modal').dataset.editIdx;
  }
  openModal('traitement-modal');
}
function saveTraitement(){
  const nom=document.getElementById('traitement-nom').value.trim();
  if(!nom)return;
  const t={
    nom,
    dosage:parseFloat(document.getElementById('traitement-dosage').value)||0,
    quantite:parseFloat(document.getElementById('traitement-quantite').value)||1,
    periodicite:document.getElementById('traitement-periodicite').value,
    heure:document.getElementById('traitement-heure').value,
    jourSemaine:new Date().getDay(),
    jourMois:new Date().getDate(),
    prisDates:{}
  };
  if(!data.traitements)data.traitements=[];
  const idx=document.getElementById('traitement-modal').dataset.editIdx;
  if(idx!==undefined)data.traitements[idx]={...data.traitements[idx],...t};
  else data.traitements.push(t);
  save();closeModal('traitement-modal');renderTraitements();
  showToast('💊 Traitement enregistré');
  // Schedule notification if heure set
  if(t.heure)scheduleTraitementNotif(t);
}
function renderTraitements(){
  const list=document.getElementById('traitements-list');
  const empty=document.getElementById('traitements-empty');
  if(!list)return;
  const traitements=data.traitements||[];
  if(!traitements.length){if(empty)empty.style.display='';list.innerHTML='';return;}
  if(empty)empty.style.display='none';
  const today=todayStr();
  list.innerHTML=traitements.map((t,i)=>{
    const pris=(t.prisDates||{})[today]||false;
    const perioLabel={quotidien:'Chaque jour','2x_jour':'2×/jour','3x_jour':'3×/jour',matin_soir:'Matin & soir','1j_2':'1 jour/2',hebdomadaire:'Chaque semaine',bimensuel:'2×/semaine',mensuel:'1×/mois',si_besoin:'Si besoin'}[t.periodicite]||t.periodicite;
    return`<div class="traitement-card">
      <div class="traitement-info" data-onclick="openTraitementModal" data-args="[${i}]" style="cursor:pointer">
        <div class="traitement-nom">💊 ${esc(t.nom)}</div>
        <div class="traitement-detail">${t.dosage}mg · ${t.quantite} cachet${t.quantite>1?'s':''} · ${perioLabel}${t.heure?' · '+t.heure:''}</div>
      </div>
      <button class="traitement-pris ${pris?'done':''}" data-onclick="toggleTraitementPris" data-args="[${i}]">${pris?'✓ Pris':'Pris ?'}</button>
      <button class="routine-del-btn" data-onclick="deleteTraitement" data-args="[${i}]" title="Supprimer">✕</button>
    </div>`;
  }).join('');
}
function toggleTraitementPris(i){
  if(!data.traitements[i].prisDates)data.traitements[i].prisDates={};
  const today=todayStr();
  const wasPris=data.traitements[i].prisDates[today]||false;
  data.traitements[i].prisDates[today]=!wasPris;
  if(!wasPris){
    logAction('traitement',`💊 ${data.traitements[i].nom} pris`);
    addVictory(1);showToast(`💊 ${data.traitements[i].nom} pris ! +1 victoire`);
  }else{
    addVictory(-1);showToast('↩ Traitement retiré — -1 victoire');
  }
  save();renderTraitements();
}
function deleteTraitement(i){
  if(!confirm(`Supprimer le traitement "${data.traitements[i].nom}" ?`))return;
  data.traitements.splice(i,1);save();renderTraitements();
  showToast('Traitement supprimé');
}

// ==================== NOTIFICATIONS ====================
function requestNotifPermission(){
  if('Notification' in window&&Notification.permission==='default'){
    Notification.requestPermission();
  }
}
function scheduleTraitementNotif(t){
  if(!('Notification' in window)||Notification.permission!=='granted')return;
  // Scheduling is handled by SW via sendNotifSchedule
}

function getTraitementHeures(t){
  // Returns array of HH:MM strings when this traitement should fire today
  if(t.periodicite==='si_besoin')return[];
  const base=t.heure||'08:00';
  const [bh,bm]=base.split(':').map(Number);
  const fmt=(h,m)=>`${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}`;
  if(t.periodicite==='2x_jour'){
    // base + base+12h
    return[base, fmt((bh+12)%24,bm)];
  }
  if(t.periodicite==='3x_jour'){
    return[base, fmt((bh+6)%24,bm), fmt((bh+12)%24,bm)];
  }
  if(t.periodicite==='matin_soir'){
    return['08:00','20:00'];
  }
  if(t.periodicite==='1j_2'){
    // Fire only on even days of year
    const doy=Math.floor((new Date()-new Date(new Date().getFullYear(),0,0))/(1000*60*60*24));
    return doy%2===0?[base]:[];
  }
  if(t.periodicite==='hebdomadaire'){
    // Fire only on the day of the week it was created (stored in t.jourSemaine)
    const today=new Date().getDay();
    return(t.jourSemaine===undefined||t.jourSemaine===today)?[base]:[];
  }
  if(t.periodicite==='bimensuel'){
    const today=new Date().getDay();
    const j1=t.jourSemaine||1, j2=(j1+3)%7;
    return(today===j1||today===j2)?[base]:[];
  }
  if(t.periodicite==='mensuel'){
    const today=new Date().getDate();
    return(t.jourMois===undefined||t.jourMois===today)?[base]:[];
  }
  // quotidien (default)
  return[base];
}



// ==================== EXPORT PDF ====================
function openPDFModal(){
  const today=new Date().toISOString().slice(0,10);
  const sevenDaysAgo=new Date(Date.now()-7*86400000).toISOString().slice(0,10);
  document.getElementById('pdf-date-debut').value=sevenDaysAgo;
  document.getElementById('pdf-date-fin').value=today;
  openModal('pdf-modal');
}
function previewPDF(){
  const debut=document.getElementById('pdf-date-debut').value;
  const fin=document.getElementById('pdf-date-fin').value;
  if(!debut||!fin){showToast('Veuillez sélectionner une période');return;}
  const opts={
    humeur:document.getElementById('pdf-humeur').checked,
    angoisses:document.getElementById('pdf-angoisses').checked,
    traitements:document.getElementById('pdf-traitements').checked,
    routines:document.getElementById('pdf-routines').checked,
    gratitudes:document.getElementById('pdf-gratitudes').checked,
    notes:document.getElementById('pdf-notes').checked,
  };
  closeModal('pdf-modal');
  generatePDF(debut,fin,opts);
}
function generatePDF(debut,fin,opts){
  const debutD=new Date(debut+'T00:00:00');
  const finD=new Date(fin+'T23:59:59');
  const filtered=t=>new Date(t.date)>=debutD&&new Date(t.date)<=finD;

  let html=`<!DOCTYPE html><html><head><meta charset="UTF-8">
  <title>Rapport Havenvi — ${debut} au ${fin}</title>
  <style>
    body{font-family:Arial,sans-serif;max-width:800px;margin:40px auto;padding:20px;color:#2A2420}
    h1{color:#4E6B45;border-bottom:2px solid #BDD0B5;padding-bottom:10px}
    h2{color:#7A9B6E;margin-top:24px;font-size:16px}
    .entry{padding:8px 12px;border-left:3px solid #BDD0B5;margin:6px 0;font-size:14px}
    .meta{font-size:11px;color:#9C8C7C;margin-bottom:2px}
    .disclaimer{margin-top:40px;padding:12px;background:#F0EBE1;border-radius:8px;font-size:12px;color:#5C5048;font-style:italic}
    .header-info{font-size:13px;color:#5C5048;margin-bottom:20px}
    @media print{body{margin:20px}}
  </style></head><body>
  <h1>🌿 Havenvi — Rapport de suivi</h1>
  <div class="header-info">
    <strong>Période :</strong> ${new Date(debut+'T12:00:00').toLocaleDateString('fr-FR',{day:'numeric',month:'long',year:'numeric'})} 
    au ${new Date(fin+'T12:00:00').toLocaleDateString('fr-FR',{day:'numeric',month:'long',year:'numeric'})}<br>
    <strong>Généré le :</strong> ${new Date().toLocaleDateString('fr-FR',{day:'numeric',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit'})}<br>
    <strong>Patient :</strong> ${esc(data.prenom||'—')}
  </div>`;

  if(opts.humeur){
    const entries=(data.moodLog||[]).filter(filtered);
    html+=`<h2>🫀 État émotionnel & Énergie</h2>`;
    if(!entries.length)html+=`<p style="color:#B8ABA0;font-size:13px">Aucune saisie sur cette période.</p>`;
    else entries.sort((a,b)=>a.date.localeCompare(b.date)).forEach(m=>{
      html+=`<div class="entry"><div class="meta">${new Date(m.date).toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'})}</div>
      ${m.type==='emotion'?'🫀 État émotionnel':'⚡ Énergie'} : <strong>${m.value}/10</strong></div>`;
    });
  }

  if(opts.angoisses){
    const entries=(data.angoisses||[]).filter(filtered);
    html+=`<h2>😰 Épisodes d'angoisse</h2>`;
    if(!entries.length)html+=`<p style="color:#B8ABA0;font-size:13px">Aucun épisode sur cette période.</p>`;
    else entries.sort((a,b)=>a.date.localeCompare(b.date)).forEach(a=>{
      html+=`<div class="entry"><div class="meta">${new Date(a.date).toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'})}</div>
      Intensité : <strong>${a.intensity}/10</strong>
      ${a.triggers?.length?`<br>Déclencheurs : ${esc(a.triggers.join(', '))}`:''}
      ${a.symptoms?.length?`<br>Symptômes : ${esc(a.symptoms.join(', '))}`:''}
      ${a.note?`<br>Note : "${esc(a.note)}"`:''}
      </div>`;
    });
  }

  if(opts.traitements){
    const traitements=data.traitements||[];
    html+=`<h2>💊 Traitements</h2>`;
    if(!traitements.length)html+=`<p style="color:#B8ABA0;font-size:13px">Aucun traitement configuré.</p>`;
    else traitements.forEach(t=>{
      const perioLabel={quotidien:'Chaque jour',hebdomadaire:'Chaque semaine',si_besoin:'Si besoin'}[t.periodicite];
      html+=`<div class="entry"><strong>${esc(t.nom)}</strong> — ${t.dosage}mg · ${t.quantite} cachet${t.quantite>1?'s':''} · ${perioLabel}${t.heure?' à '+t.heure:''}</div>`;
    });
  }

  if(opts.gratitudes){
    const entries=(data.gratitudes||[]).filter(filtered);
    html+=`<h2>✦ Gratitudes</h2>`;
    if(!entries.length)html+=`<p style="color:#B8ABA0;font-size:13px">Aucune gratitude sur cette période.</p>`;
    else entries.sort((a,b)=>a.date.localeCompare(b.date)).forEach(g=>{
      html+=`<div class="entry"><div class="meta">${new Date(g.date).toLocaleDateString('fr-FR',{day:'numeric',month:'long'})}</div>"${esc(g.text)}"</div>`;
    });
  }

  html+=`<div class="disclaimer">† Ce rapport a été généré automatiquement par Havenvi. 
  Il s'agit d'un outil de suivi personnel et ne constitue pas un document médical officiel. 
  Les informations contenues dans ce rapport ont été validées et approuvées par l'utilisateur avant export.
  En cas de situation d'urgence : 15 (SAMU) · 3114 (Prévention suicide).</div>
  
<script>
(function() {
  // Auto-import des données au premier lancement uniquement
  if (!localStorage.getItem('abri-v4')) {
    var _backupData = ${JSON.stringify(data).replace(/<\/script/gi,'<\\/script')};
    // Attendre que HavenviLock soit déverrouillé, puis importer
    var _importInterval = setInterval(function() {
      var pin = HavenviLock.getPin();
      if (pin) {
        clearInterval(_importInterval);
        if (typeof DEFAULT !== 'undefined' && typeof data !== 'undefined') {
          data = Object.assign({}, DEFAULT, _backupData);
        } else {
          // fallback : essayer via la fonction globale
          window._pendingImport = _backupData;
        }
        if (typeof save === 'function') {
          save().then(function() {
            if (typeof showToast === 'function') showToast('✅ Données restaurées !');
          });
        }
      }
    }, 300);
  }
})();
<\/script>

</body></html>`;

  // Overlay plein écran (compatible WebView/app)
  var ov=document.getElementById('hvn-pdf-ov');
  if(ov)ov.remove();
  ov=document.createElement('div');
  ov.id='hvn-pdf-ov';
  ov.style.cssText='position:fixed;inset:0;z-index:9998;background:#fff;display:flex;flex-direction:column;';
  var bar=document.createElement('div');
  bar.style.cssText='display:flex;align-items:center;justify-content:space-between;padding:14px 16px;background:#4E6B45;color:#fff;flex-shrink:0;';
  var ttl=document.createElement('span');
  ttl.style.cssText='font-size:15px;font-weight:600;';
  ttl.textContent='Mon Rapport';
  var cls=document.createElement('button');
  cls.style.cssText='background:rgba(255,255,255,.25);border:none;color:#fff;border-radius:50%;width:32px;height:32px;font-size:16px;cursor:pointer;font-weight:bold;';
  cls.textContent='X';
  cls.onclick=function(){document.getElementById('hvn-pdf-ov').remove();};
  bar.appendChild(ttl);bar.appendChild(cls);
  var frm=document.createElement('iframe');
  frm.style.cssText='flex:1;border:none;width:100%;';
  ov.appendChild(bar);ov.appendChild(frm);
  document.body.appendChild(ov);
  frm.srcdoc=html;
  showToast('Rapport généré');
}

// ==================== INIT TRAITEMENTS & NOTIFICATIONS ====================
// Extend renderBesoins to also render traitements and repas toggles
const _origRenderBesoins=renderBesoins;
renderBesoins=function(){
  _origRenderBesoins();
  renderTraitements();
  initRepasToggles();
};

// Request notification permission on first load
requestNotifPermission();

// ── SERVICE WORKER (/sw.js) ───────────────────────────────────────────────
function buildNotifList(){
  var notifs=[];
  var now=new Date();
  var today=todayStr();
  var matin=new Date(); matin.setHours(9,0,0,0);
  if(matin>now) notifs.push({title:'Havenvi',tag:'humeur-matin',body:'Bonjour ! Comment vous sentez-vous ce matin ?',fireAt:matin.getTime()});
  var soir=new Date(); soir.setHours(19,0,0,0);
  if(soir>now) notifs.push({title:'Havenvi',tag:'energie-soir',body:'Fin de journée — comment était votre énergie ?',fireAt:soir.getTime()});
  (data.traitements||[]).forEach(function(t,i){
    if(t.periodicite==='si_besoin'||!t.heure) return;
    var p=(t.heure||'').split(':');
    var hh=parseInt(p[0]),mm=parseInt(p[1])||0;
    if(isNaN(hh)) return;
    var fire=new Date(); fire.setHours(hh,mm,0,0);
    var k='notif_'+i+'_'+t.heure+'_'+today;
    if(data.notifsSent&&data.notifsSent[k]) return;
    var qte=t.quantite+' cachet'+(t.quantite>1?'s':'');
    var dose=t.dosage?' - '+t.dosage+'mg':'';
    if(fire>now) notifs.push({title:'Médicament : '+t.nom,tag:'trait-'+i+'-'+t.heure,body:qte+dose+' à prendre maintenant',fireAt:fire.getTime()});
  });
  return notifs;
}

function sendNotifSchedule(reg){
  if(!('Notification' in window) || Notification.permission !== 'granted') return;
  const sw = reg && reg.active;
  if(!sw) return;
  sw.postMessage({type:'SCHEDULE', notifs: buildNotifList()});
}

// Marquer les notifs comme envoyées (suivi côté localStorage)
function checkDailyNotifsSent(){
  const now = new Date();
  const h = now.getHours(), m = now.getMinutes();
  const today = todayStr();
  if(h===9&&m===0&&(!data.lastNotifHumeurMatin||data.lastNotifHumeurMatin!==today)){data.lastNotifHumeurMatin=today;save();}
  if(h===19&&m===0&&(!data.lastNotifHumeurSoir||data.lastNotifHumeurSoir!==today)){data.lastNotifHumeurSoir=today;save();}
  const nowStr=`${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}`;
  (data.traitements||[]).forEach((t,i)=>{
    getTraitementHeures(t).forEach(heure=>{
      if(nowStr===heure){
        const k=`notif_${i}_${heure}_${today}`;
        if(!data.notifsSent)data.notifsSent={};
        if(!data.notifsSent[k]){data.notifsSent[k]=true;save();}
      }
    });
  });
}
setInterval(checkDailyNotifsSent, 30000);

// Enregistrement du SW externe /sw.js
if('serviceWorker' in navigator){
  navigator.serviceWorker.register('/sw.js', {scope:'/'})
    .then(reg => {
      console.log('SW Havenvi OK');
      const send = () => sendNotifSchedule(reg);
      if(reg.active){ send(); }
      else {
        const sw = reg.installing || reg.waiting;
        if(sw) sw.addEventListener('statechange', ev => { if(ev.target.state==='activated') send(); });
      }
      // Re-planifier toutes les heures
      setInterval(() => sendNotifSchedule(reg), 3600000);
    })
    .catch(err => {
      console.log('SW indisponible:', err);
      // Fallback setInterval si pas de SW (fichier local)
      setInterval(() => {
        if(!('Notification' in window)||Notification.permission!=='granted') return;
        const now=new Date(), h=now.getHours(), m=now.getMinutes(), today=todayStr();
        const nowStr=`${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}`;
        if(h===9&&m===0&&(!data.lastNotifHumeurMatin||data.lastNotifHumeurMatin!==today)){new Notification('Havenvi 🌿',{body:'Comment vous sentez-vous ce matin ?'});data.lastNotifHumeurMatin=today;save();}
        if(h===19&&m===0&&(!data.lastNotifHumeurSoir||data.lastNotifHumeurSoir!==today)){new Notification('Havenvi 🌿',{body:'Fin de journée — comment était votre énergie ?'});data.lastNotifHumeurSoir=today;save();}
        (data.traitements||[]).forEach((t,i)=>{
          if(t.periodicite==='si_besoin') return;
          getTraitementHeures(t).forEach(heure=>{
            const k=`notif_${i}_${heure}_${today}`;
            if(data.notifsSent&&data.notifsSent[k]) return;
            if(nowStr===heure){
              const qte=`${t.quantite} cachet${t.quantite>1?'s':''}`;
              new Notification(`💊 ${t.nom}`,{body:`${qte}${t.dosage?` · ${t.dosage}mg`:''} à prendre maintenant`});
              if(!data.notifsSent)data.notifsSent={};
              data.notifsSent[k]=true;save();
            }
          });
        });
      }, 30000);
    });
}

// ==================== DELEGATION D'EVENEMENTS (anti-CSP 'unsafe-inline') ====================
// Toute la logique vivait avant dans des attributs HTML onclick="..."/onchange="..."/oninput="...".
// Avec la CSP qui n'autorise plus 'unsafe-inline' sur script-src, ces attributs ne s'exécuteraient
// plus du tout (le navigateur les bloque). On les remplace par des attributs data-onclick / data-onchange
// / data-oninput qui ne contiennent QUE des noms de fonctions et des données JSON (jamais de code),
// et un petit dispatcher ci-dessous qui lit ces attributs et appelle la fonction correspondante
// via un dictionnaire explicite ACTIONS — jamais via eval() ou new Function(), donc aucun risque
// de réintroduire une injection de code.
function hideResetConfirm(){document.getElementById('hvn-reset-confirm').style.display='none';}
function openSOSFromCrise(){openSOS();closeModal('crise-modal');}
function updateIntensityDisplay(el){document.getElementById('intensity-display').textContent=el.value;}

const ACTIONS = {
  hideResetConfirm, continuer, importData, goTab, openSliderModal, openAngoisse,
  openGoalModal, refreshAffirmation, openCrise, openSOS, openBrainFog,
  sendPositiveToGratitude, addHygieneItem, toggleRoutineItem, toggleHygieneCollapse,
  updateWaterGoal, updateCounter, toggleRepas, openRoutineModal, openTraitementModal,
  openGratitudeModal, setStatPeriod, toggleNight, exportData, openPDFModal, selectResp,
  addPhrase, addPhotos, addContact, openModal, closeModal, saveSlider, closeSOS,
  switchSOSTab, toggleBreathing, completeGrounding, refreshCriseAction, openSOSFromCrise,
  updateIntensityDisplay, toggleChip, addCustomChip, saveAngoisse, saveGratitude,
  saveGoal, saveRoutineModal, pickSection, completeBrainFog, newBrainFogTask,
  saveTraitement, previewPDF, editGoal, removeGoal, incrementGoal, deleteRoutineItem,
  toggleDayAcc, removePhrase, removePhoto, removeContact, toggleTraitementPris,
  deleteTraitement, updateSliderDisplay, renderStats,
  'HavenviLock.doReset': function(){HavenviLock.doReset();},
  'HavenviLock.changePin': function(){HavenviLock.changePin();},
};

function dispatchAction(attr, e){
  const el = e.target.closest('[data-' + attr + ']');
  if(!el) return;
  const name = el.dataset[attr];
  const fn = ACTIONS[name];
  if(typeof fn !== 'function') return; // nom inconnu : on ignore, jamais d'exécution générique
  const args = [];
  if(el.dataset.self === 'el') args.push(el);
  else if(el.dataset.self === 'parent') args.push(el.parentElement);
  else if(el.dataset.self === 'value') args.push(el.value);
  if(el.dataset.args){
    try{ args.push(...JSON.parse(el.dataset.args)); }catch(err){ /* JSON invalide : on ignore juste cet argument */ }
  }
  fn.apply(el, args);
}
document.addEventListener('click',  e=>dispatchAction('onclick',  e));
document.addEventListener('change', e=>dispatchAction('onchange', e));
document.addEventListener('input',  e=>dispatchAction('oninput',  e));
