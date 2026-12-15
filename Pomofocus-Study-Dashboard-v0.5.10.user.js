// ==UserScript==
// @name         Pomofocus Study Dashboard
// @namespace    sahil.study.dashboard
// @version      0.5.10
// @match        https://pomofocus.io/*
// @grant        none
// @run-at       document-idle
// @noframes
// ==/UserScript==
(() => {
  'use strict';
  const KEY='study-dashboard-v01', PAGE_ZOOM=.75;
  const ORANGE_LIMIT=900, PREDICTION_DELAY=900;
  const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
  const dayKey=d=>[d.getFullYear(),d.getMonth()+1,d.getDate()].join('-');
  const clock=(d=new Date())=>d.getHours()*3600+d.getMinutes()*60+d.getSeconds();
  const timeSec=s=>{const [h,m]=String(s).split(':').map(Number);return h*3600+m*60;};
  const pad=n=>String(n).padStart(2,'0');
  const timeStr=s=>pad(Math.floor(s/3600))+':'+pad(Math.floor(s%3600/60));
  const fmt=s=>{const m=Math.floor(Math.max(0,s)/60);return Math.floor(m/60)+'h '+pad(m%60)+'m';};
  const read=()=>{try{return JSON.parse(localStorage.getItem(KEY))||{};}catch{return {};}};
  const saved=read();
  let config={start:'06:00',end:'21:00',target:10,...saved.config};
  let day=dayKey(new Date()), total=saved.day===day?Math.max(0,Number(saved.total)||0):0;
  let startAt=saved.day===day?(Number.isFinite(saved.startAt)?saved.startAt:total>0?timeSec(config.start):null):null;
  let previous=null,panel=null,lastWrite='',lastRender=-1,storageOK=true;
  // Each minute stores observed wall seconds and credited focus seconds.
  // Keep only a small rolling history; report totals do not reveal the
  // exact distribution of historical study within a session.
  let recent=saved.day===day&&saved.recent&&typeof saved.recent==='object'&&!Array.isArray(saved.recent)?saved.recent:{};
  function pruneRecent(at){
    const first=Math.floor(at/60000)-61;
    for(const k of Object.keys(recent))if(Number(k)<first||Number(k)>Math.floor(at/60000))delete recent[k];
  }
  function recordRecent(a,b,credited){
    if(!a||!b||a.day!==b.day)return;
    const duration=(b.at-a.at)/1000;
    if(duration<=0||duration>3600)return;
    // Trust short observations. For throttled background tabs, accept
    // longer intervals only when the timer proves it ran continuously.
    if(duration>5&&!(a.running&&b.running&&a.mode===b.mode&&
      Math.abs((a.left-b.left)-duration)<=2))return;
    // A mode transition across a long sample is ambiguous.
    if(duration>5&&a.mode!==b.mode)return;
    let from=Math.max(a.at,b.at-3660000);
    const ratio=clamp(credited/duration,0,1);
    while(from<b.at){
      const k=Math.floor(from/60000),to=Math.min(b.at,(k+1)*60000),dt=(to-from)/1000;
      const old=recent[k]||[0,0];
      recent[k]=[Math.min(60,old[0]+dt),Math.min(60,old[1]+dt*ratio)];
      from=to;
    }
  }
  function recentPace(at){
    const end=Math.floor(at/60000);
    let observed=0,focus=0;
    for(let k=end-60;k<end;k++){
      const row=recent[k];
      if(!Array.isArray(row)||!Number.isFinite(row[0])||!Number.isFinite(row[1]))continue;
      observed+=clamp(row[0],0,60);focus+=clamp(row[1],0,60);
    }
    // Do not extrapolate across a missing hour after installation,
    // a browser shutdown, or an interval that could not be observed.
    return observed>=3590?clamp(focus/3600,0,1):null;
  }
  function save(){
    const data=JSON.stringify({config,day,total,startAt,recent});
    if(data===lastWrite)return;
    try{localStorage.setItem(KEY,data);lastWrite=data;storageOK=true;}catch{storageOK=false;}
  }
  // Do not zoom the body: it clips fixed-position report dialogs.
  const text=e=>(e.textContent||'').trim().toLowerCase();
  const visible=e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
  function hideHeader(){
    if(document.querySelector('[data-sd-header="1"]'))return;
    const logo=document.querySelector('img[src*="icon-white2.png"]');
    const report=[...document.querySelectorAll('button')].find(b=>visible(b)&&text(b)==='report');
    const setting=[...document.querySelectorAll('button')].find(b=>visible(b)&&text(b)==='setting');
    const profile=document.querySelector('img[alt="user picture"]');
    if(!logo||!report||!setting)return;
    let header=logo.parentElement;
    while(header&&header!==document.body&&(!header.contains(report)||!header.contains(setting)||(profile&&!header.contains(profile))))header=header.parentElement;
    if(!header||header===document.body||header.querySelector('#sd-study-host')||[...header.querySelectorAll('button')].some(b=>text(b)==='pomodoro'))return;
    // Hide the navigation row only; leave the report/settings dialogs mounted.
    if(header.querySelector('input,textarea,canvas')||/activity summary|focus time detail|time \(minutes\)/i.test(header.innerText||''))return;
    const parent=header.parentElement;
    const hideLine=el=>{
      if(!el||el.textContent.trim()||el.querySelector('button,input,a,canvas,iframe,img'))return;
      const r=el.getBoundingClientRect();
      if(r.width>=1&&r.height>0&&r.height<=18)el.style.setProperty('display','none','important');
    };
    hideLine(header.nextElementSibling);
    hideLine(header.previousElementSibling);
    if(parent&&parent.children.length<=3){
      for(const child of parent.children)if(child!==header)hideLine(child);
      if(!parent.querySelector('#sd-study-host')&&![...parent.querySelectorAll('button')].some(b=>text(b)==='pomodoro')){
        parent.style.borderBottom='0';
        hideLine(parent.nextElementSibling);
      }
    }
    header.style.setProperty('display','none','important');
    header.dataset.sdHeader='1';
  }
  // The native session-progress fill may be only a few pixels wide.
  // Restrict fallback detection to thin, noninteractive elements above
  // our dashboard, rather than hiding progress bars elsewhere on the site.
  let lastNativeProgressScan=0;
  function hideNativeProgress(){
    const host=document.getElementById('sd-study-host');
    if(!host||window.scrollY>2)return;
    const now=Date.now();
    if(now-lastNativeProgressScan<5000)return;
    lastNativeProgressScan=now;
    const top=host.getBoundingClientRect().top;
    if(top<4)return;
    for(const el of document.querySelectorAll('div,span,progress,[role="progressbar"]')){
      if(el.contains(host)||host.contains(el)||el.closest('button,a,form,[role="dialog"],[role="menu"]'))continue;
      if((el.textContent||'').trim()||el.querySelector('button,a,input,textarea,canvas,img,svg,iframe'))continue;
      const r=el.getBoundingClientRect();
      if(r.width<1||r.height<=0||r.height>12||r.top< -2||r.bottom>Math.min(top-2,48))continue;
      const css=getComputedStyle(el);
      if(css.display==='none'||css.visibility==='hidden')continue;
      el.style.setProperty('visibility','hidden','important');
    }
  }
  function detectMode(box){
    const names=['pomodoro','short break','long break'];
    const buttons=[...box.querySelectorAll('button')].filter(b=>visible(b)&&names.includes(text(b)));
    if(buttons.length!==3)return null;
    const scores=buttons.map(b=>{
      const css=getComputedStyle(b);let score=0;
      if(b.getAttribute('aria-pressed')==='true'||b.getAttribute('aria-selected')==='true'||b.getAttribute('data-state')==='active')score+=100;
      if(css.backgroundColor!=='transparent'&&css.backgroundColor!=='rgba(0, 0, 0, 0)')score+=10;
      score+=(parseInt(css.fontWeight)||400)/100;
      return {button:b,score};
    }).sort((a,b)=>b.score-a.score);
    return scores[0].score===scores[1].score?null:text(scores[0].button)==='pomodoro'?'focus':'break';
  }
  function locate(){
    const buttons=[...document.querySelectorAll('button')].filter(visible);
    const pom=buttons.find(b=>text(b)==='pomodoro');
    const timer=buttons.find(b=>/spacebar.*start\/pause/i.test(b.title))||buttons.find(b=>['start','pause','resume'].includes(text(b)));
    if(!pom||!timer)return null;
    let box=pom.parentElement;
    while(box&&box!==document.body&&!box.contains(timer))box=box.parentElement;
    if(!box||box===document.body)return null;
    let match=document.title.match(/^(\d{1,5}):(\d{2})/);
    if(!match){for(const el of box.querySelectorAll('div,span')){if(!visible(el)||el.children.length)continue;match=text(el).match(/^(\d{1,5}):(\d{2})$/);if(match)break;}}
    const mode=detectMode(box);
    return {box,timer,sample:!match||!mode||Number(match[2])>59?null:{mode,left:Number(match[1])*60+Number(match[2]),running:text(timer)==='pause',at:Date.now(),day:dayKey(new Date())}};
  }
  // Keep the real timer button in its original React container.
  // Visually collapse other timer controls without removing their layout
  // boxes entirely, so mode detection still reads their computed styles.
  function compactTimer(box,timer){
    const conceal=el=>{
      if(el.dataset.sdConcealed==='1')return;
      el.dataset.sdConcealed='1';
      el.setAttribute('inert','');
      el.setAttribute('aria-hidden','true');
      for(const [k,v] of Object.entries({
        position:'absolute',width:'1px',height:'1px',
        minWidth:'0',minHeight:'0',maxWidth:'1px',maxHeight:'1px',
        margin:'0',padding:'0',border:'0',overflow:'hidden',
        clipPath:'inset(50%)',pointerEvents:'none'
      }))el.style[k]=v;
    };
    // Hide siblings on the path from the start/pause button to the timer box.
    // This includes the countdown, mode buttons and the skip button.
    let node=timer;
    while(node&&node!==box){
      const parent=node.parentElement;
      if(!parent)break;
      for(const sibling of parent.children)if(sibling!==node)conceal(sibling);
      if(parent!==box){
        parent.style.margin='0';
        parent.style.padding='0';
        parent.style.justifyContent='center';
      }
      node=parent;
    }
    timer.style.setProperty('margin','0','important');
    if(box.dataset.sdCompact!=='1'){
      box.dataset.sdCompact='1';
      box.style.zoom=PAGE_ZOOM;
      box.style.padding='0';
      box.style.setProperty('background','transparent','important');
      box.style.setProperty('box-shadow','none','important');
      box.style.setProperty('border','0','important');
      box.style.setProperty('margin','0 auto 4px','important');
      box.style.minHeight='0';
      box.style.height='auto';
      box.style.textAlign='center';
    }
  }
  // Hide only the task summary between the timer and the Tasks heading,
  // plus the standalone Add Task control and estimated finish line.
  function tidyTasks(box){
    const candidates=[...document.querySelectorAll('div,span,p,h2,h3,h4,button')];
    const heading=candidates.find(el=>text(el)==='tasks'&&visible(el)&&
      ![...el.children].some(c=>text(c)==='tasks'));
    if(!heading)return;
    const follows=(a,b)=>Boolean(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING);
    const between=el=>!box.contains(el)&&!el.contains(box)&&!el.contains(heading)&&follows(box,el)&&follows(el,heading);
    const hide=el=>{if(el)el.style.setProperty('display','none','important');};
    for(const el of candidates){
      if(!between(el)||!/^#\d+$/.test(text(el)))continue;
      let row=el;
      while(row.parentElement&&between(row.parentElement)&&
        !row.parentElement.querySelector('button,input,textarea,form')&&
        (row.parentElement.textContent||'').trim().length<=300)row=row.parentElement;
      hide(row);
      // Some builds render the current task as a separate sibling.
      const next=row.nextElementSibling;
      if(next&&between(next)&&!next.querySelector('button,input,textarea,form')&&
        !next.matches('button,input,textarea,form'))hide(next);
    }
    for(const el of candidates){
      if(!follows(heading,el)||el.contains(heading))continue;
      if(text(el)==='add task'&&!el.closest('form')&&
        ![...el.children].some(c=>text(c)==='add task')){
        let control=el.closest('button,[role="button"]')||el;
        if(!control.contains(heading)&&follows(heading,control)&&text(control)==='add task'){
          while(control.parentElement&&text(control.parentElement)==='add task'&&
            !control.parentElement.querySelector('input,textarea,form')&&
            !control.parentElement.contains(heading)&&
            follows(heading,control.parentElement)){
            control=control.parentElement;
          }
          // Do not hide task controls inside settings or template dialogs.
          // The main control carries the plus-circle icon.
          if(control.querySelector('img[src*="plus-circle-white"]'))hide(control);
        }
      }
      if(/^pomos:\s*\d+\s*\/\s*\d+\s*finish at:/i.test((el.textContent||'').trim())&&
        (el.textContent||'').trim().length<120&&!el.querySelector('button,input,form')){
        hide(el);
      }
    }
    let row=heading;
    while(row.parentElement&&follows(box,row.parentElement)&&
      !row.parentElement.contains(box)&&
      text(row.parentElement).length<120&&!row.parentElement.querySelector('input,form')){
      row=row.parentElement;
    }
    row.style.marginTop='0';
  }
  let reportSeen=false, importNote='';
  function parseReportRows(container){
    const datePattern=/^\d{1,2}-[A-Za-z]{3}-\d{4}$/;
    const rangePattern=/^(\d{1,2}):(\d{2})\s*~\s*\d{1,2}:\d{2}$/;
    const dateElements=[...container.querySelectorAll('div,span,td,p')].filter(el=>
      visible(el)&&datePattern.test((el.innerText||'').trim())&&
      ![...el.children].some(c=>datePattern.test((c.innerText||'').trim())));
    const rows=[];
    for(const leaf of dateElements){
      let row=leaf, result=null;
      while(row&&row!==container){
        const lines=(row.innerText||'').split(/\n/).map(x=>x.trim()).filter(Boolean);
        const dates=lines.filter(x=>datePattern.test(x));
        if(dates.length>1)break;
        const ti=lines.findIndex(x=>rangePattern.test(x));
        if(dates.length===1&&ti>=0){
          const nums=lines.slice(ti+1).filter(x=>/^\d+$/.test(x));
          if(nums.length===1){
            const t=lines[ti].match(rangePattern);
            const mins=Number(nums[0]),h=Number(t[1]),m=Number(t[2]);
            if(h<24&&m<60&&mins<=1440)
              result={date:dates[0].toLowerCase(),start:h*3600+m*60,mins};
            break;
          }
        }
        row=row.parentElement;
      }
      if(!result)return null;
      rows.push(result);
    }
    return rows.length?rows:null;
  }
  function readDetailReport(){
    const heading=[...document.querySelectorAll('h1,h2,h3,h4,div,span,p')].find(el=>
      visible(el)&&text(el)==='focus time detail'&&
      ![...el.children].some(c=>text(c)==='focus time detail'));
    if(!heading)return null;
    let container=heading.parentElement;
    while(container&&container!==document.body){
      const t=container.innerText||'';
      if(/\bMinutes\b/i.test(t)&&/\d{1,2}-[A-Za-z]{3}-\d{4}/.test(t))
        return {rows:parseReportRows(container)};
      container=container.parentElement;
    }
    return {rows:null};
  }
  function importReport(sample){
    const detail=readDetailReport();
    if(!detail){reportSeen=false;return;}
    if(reportSeen||!detail.rows)return;
    reportSeen=true;
    if(!sample||sample.running){importNote='Pause and reopen Detail to sync';return;}
    const d=new Date(), months=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
    const today=pad(d.getDate())+'-'+months[d.getMonth()]+'-'+d.getFullYear();
    const normalized=x=>x.replace(/^0(?=\d-)/,'');
    const rows=detail.rows.filter(r=>normalized(r.date)===normalized(today));
    // If a full page contains only today's rows, earlier rows might be
    // on another page. Refuse to replace the total with a partial count.
    if(!rows.length|| (rows.length===detail.rows.length&&rows.length>=8)){
      importNote='Report sync skipped: no complete daily total';
      return;
    }
    const sum=rows.reduce((a,r)=>a+r.mins,0)*60;
    if(sum>86400){importNote='Report sync skipped: invalid total';return;}
    total=sum;
    const earliest=Math.min(...rows.map(r=>r.start));
    startAt=startAt===null?earliest:Math.min(startAt,earliest);
    previous=sample;
    importNote='';
    lastRender=-1;
  }
  function credit(a,b){
    if(!a||!b||a.day!==b.day||a.mode!=='focus'||!a.running)return 0;
    const elapsed=(b.at-a.at)/1000;if(elapsed<=0)return 0;
    if(b.mode==='focus'&&b.left<=a.left){const delta=a.left-b.left;return delta<=elapsed+2?delta:0;}
    return a.left<=3&&a.left<=elapsed+1?a.left:0;
  }
  function build(box){
    const host=document.createElement('section');host.id='sd-study-host';
    host.style.cssText='display:block;position:relative;left:50%;transform:translateX(-50%);width:min(580px, calc(100vw - 42px));max-width:none;margin:0 0 16px;padding:18px 20px;box-sizing:border-box;background:rgba(255,255,255,.1);border-radius:6px;color:white;text-align:left;';
    const root=host.attachShadow({mode:'open'});
    root.innerHTML=[
      '<style>',
      '*{box-sizing:border-box}.panel{width:100%;font-family:inherit;font-size:18px;line-height:1.4;color:white}',
      '.head,.summary,.row{display:flex;justify-content:space-between;align-items:center;gap:12px}',
      '.head{font-size:17px;font-weight:bold}.summary{margin-top:7px;font-size:28px;font-weight:bold;font-variant-numeric:tabular-nums}',
      '.track-area{padding:30px 4px 33px}.track{position:relative;height:26px;background:rgba(0,0,0,.15);border-radius:5px}',
      '.fill,.gap{position:absolute;height:100%;border-radius:3px}.fill{left:0;background:rgba(255,255,255,.7)}',
      '.marker{position:absolute;width:3px;height:38px;top:-6px;background:white;transform:translateX(-50%);z-index:3}',
      '.marker span{position:absolute;left:50%;transform:translateX(-50%);white-space:nowrap;font-size:13px;font-weight:bold}',
      '.marker.edge-start span{left:0;transform:none}.marker.edge-end span{left:0;transform:translateX(-100%)}',
      '.actual span{bottom:40px}.ideal span{top:40px}.ideal{background:rgba(255,255,255,.75);z-index:2}',
      '.stats{display:grid;grid-template-columns:1fr 1fr;grid-auto-rows:1fr;gap:13px 16px;margin-top:4px;text-align:center}.stats[hidden]{display:none}.panel{cursor:pointer}.panel form,.panel .status{cursor:auto}.head span[role=button]:focus-visible{outline:1px solid white;outline-offset:4px}',
      '.stat{background:rgba(0,0,0,.09);border-radius:5px;padding:8px 4px;min-width:0}.label{font-size:14px;opacity:.85}',
      '.value{font-size:23px;font-weight:bold;margin-top:3px;font-variant-numeric:tabular-nums}.note{font-size:12px;margin-top:3px;opacity:.9}.note:empty{display:none}.recent{font-size:14px;font-weight:600;margin-top:5px;opacity:.95;font-variant-numeric:tabular-nums}',
      '.row{margin-top:10px;font-size:15px}.status{margin-top:9px;text-align:center;font-size:12px;opacity:.75}',
      'button{background:rgba(255,255,255,.17);color:white;font:inherit;font-weight:bold;border:0;border-radius:4px;padding:5px 10px;cursor:pointer}',
      'button:hover{background:rgba(255,255,255,.25)}#settings{width:24px;height:24px;padding:4px;display:grid;place-items:center;background:transparent;opacity:.45}#settings:hover,#settings:focus-visible{opacity:1;background:rgba(255,255,255,.1)}#settings svg{width:16px;height:16px;display:block}',
      'input{width:120px;padding:5px;border:0;border-radius:4px;background:rgba(255,255,255,.9);color:#333;font:inherit}',
      'form{border-top:1px solid rgba(255,255,255,.3);margin-top:12px;padding-top:10px;font-size:16px}form[hidden]{display:none}',
      'label{display:flex;align-items:center;justify-content:space-between;margin:8px 0;gap:10px}small{display:block;opacity:.8;margin:8px 0;font-size:13px}#error{color:#ffb5b5}',
      '</style>',
      '<div class="panel"><div class="head"><span id="toggleStats" role="button" tabindex="0" aria-controls="stats" aria-expanded="true" title="Click the dashboard to collapse or expand statistics">Daily study target</span><button type="button" id="settings" title="Settings" aria-label="Settings"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 2h4l.6 3 2 .9 2.6-1.7 2.8 2.8-1.7 2.6.9 2 3 .6v4l-3 .6-.9 2 1.7 2.6-2.8 2.8-2.6-1.7-2 .9-.6 3h-4l-.6-3-2-.9-2.6 1.7L2 21.4l1.7-2.6-.9-2-3-.6v-4l3-.6.9-2L2 7l2.8-2.8 2.6 1.7 2-.9z" transform="translate(1 0) scale(.86)"/><circle cx="11.3" cy="12.2" r="3.3"/></svg></button></div>',
      '<div class="summary"><span id="total"></span><span id="percent"></span></div>',
      '<div class="track-area"><div class="track"><div class="fill"></div><div class="gap"></div><div class="marker actual"><span>Actual</span></div><div class="marker ideal"><span>Ideal</span></div></div></div>',
      '<div class="stats" id="stats"><div class="stat"><div class="label">Schedule</div><div class="value" id="schedule"></div></div>',
      '<div class="stat"><div class="label" title="Large figure uses the last 60 minutes; avg uses the entire study day">Projected total</div><div class="value" id="prediction"></div><div class="note" id="predictionNote"></div><div class="recent" id="recentPrediction"></div></div>',
      '<div class="stat"><div class="label" title="Large figure uses the last 60 minutes; avg uses the entire study day">Current pace</div><div class="value" id="currentPace"></div><div class="recent" id="recentPace"></div></div>',
      '<div class="stat"><div class="label">Required pace</div><div class="value" id="requiredPace"></div><div class="note" id="feasibility"></div></div></div>',
      '<div class="status" id="status"></div>',
      '<form hidden><label>Today’s start time<input id="start" type="time"></label><small>Leave blank to begin automatically with the first focus session.</small>',
      '<label>Day ends<input id="end" type="time" required></label><label>Target (hours)<input id="target" type="number" min=".25" max="24" step=".25" required></label>',
      '<label>Today’s studied hours<input id="manual" type="number" min="0" max="24" step="any" placeholder="Unchanged"></label><small>Enter existing study time only to correct today’s total.</small>',
      '<div id="error"></div><button type="submit">Save</button></form></div>'
    ].join('');
    const $=id=>root.getElementById(id),form=root.querySelector('form');
    const applyCollapse=()=>{
      const collapsed=config.statsCollapsed===true;
      $('stats').hidden=collapsed;
      $('toggleStats').setAttribute('aria-expanded',String(!collapsed));
    };
    const toggle=()=>{config.statsCollapsed=!config.statsCollapsed;applyCollapse();save();};
    applyCollapse();
    root.querySelector('.panel').addEventListener('click',e=>{
      if(e.target.closest('button,form,input,label,.status'))return;
      if(String(window.getSelection()||'').trim())return;
      toggle();
    });
    $('toggleStats').addEventListener('keydown',e=>{
      if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();toggle();}
    });
    $('settings').onclick=()=>{form.hidden=!form.hidden;if(!form.hidden){$('start').value=startAt===null?'':timeStr(startAt);$('end').value=config.end;$('target').value=config.target;$('manual').value='';$('error').textContent='';}};
    for(const event of ['keydown','keyup','keypress'])root.addEventListener(event,e=>e.stopPropagation());
    form.onsubmit=e=>{
      e.preventDefault();
      const end=timeSec($('end').value),target=Number($('target').value),start=$('start').value?timeSec($('start').value):null,manual=$('manual').value;
      const nextTotal=manual===''?total:Number(manual)*3600;
      if(!Number.isFinite(end)||!Number.isFinite(target)||target<=0||target>24||!Number.isFinite(nextTotal)||nextTotal<0||nextTotal>86400||(start!==null&&(!Number.isFinite(start)||start>=end||start>clock()))||(start===null&&nextTotal>0)){$('error').textContent='Check the start time, end time and target.';return;}
      config.end=$('end').value;config.target=target;startAt=start;total=Math.round(nextTotal);
      previous=locate()?.sample||null;save();form.hidden=true;lastRender=-1;tick();
    };
    box.insertAdjacentElement('beforebegin',host);panel={host,root,$};lastRender=-1;
  }
  function feasibility(pace,needed){
    if(needed===0)return ['Target achieved','#8cf0a8'];
    if(pace>60)return ['Unachievable','#cccccc'];
    if(pace>55)return ['Critical','#ff8989'];
    if(pace>50)return ['Difficult','#ffc16b'];
    if(pace>45)return ['Demanding','#ffeb80'];
    return ['Manageable','#8cf0a8'];
  }
  function render(){
    if(!panel)return;
    const {root,$}=panel,now=clock(),target=config.target*3600,end=timeSec(config.end);
    const elapsed=startAt===null?0:Math.max(0,now-startAt),windowLength=startAt===null?0:Math.max(0,end-startAt),remaining=Math.max(0,end-now);
    const expected=windowLength>0?target*clamp(elapsed/windowLength,0,1):0,gap=total-expected,pace=elapsed>0?total/elapsed:null;
    const predicted=remaining===0&&startAt!==null?total:elapsed<PREDICTION_DELAY||pace===null||pace>1.02?null:total+clamp(pace,0,1)*remaining;
    const needed=Math.max(0,target-total),required=needed===0?0:remaining>0?needed/remaining*60:Infinity;
    const [label,colorF]=feasibility(required,needed);
    const actualPct=clamp(total/target*100,0,100),idealPct=clamp(expected/target*100,0,100);
    const color=gap>=0?'#8cf0a8':gap>=-ORANGE_LIMIT?'#ffc16b':'#ff8989';
    $('total').textContent=fmt(total)+' / '+fmt(target);$('percent').textContent=Math.floor(total/target*100)+'%';
    for(const [selector,pct] of [['.actual',actualPct],['.ideal',idealPct]]){
      const marker=root.querySelector(selector);marker.style.left=pct+'%';
      marker.classList.toggle('edge-start',pct<5);marker.classList.toggle('edge-end',pct>95);
    }
    root.querySelector('.fill').style.width=Math.min(actualPct,idealPct)+'%';
    const segment=root.querySelector('.gap');segment.style.left=Math.min(actualPct,idealPct)+'%';segment.style.width=Math.abs(actualPct-idealPct)+'%';segment.style.background=color;
    $('schedule').textContent=startAt===null?'Not started':Math.abs(gap)<60?'On track':(gap>=0?'+':'−')+fmt(Math.abs(gap));
    $('schedule').style.color=startAt===null?'white':color;
    const rolling=recentPace(Date.now());
    const recentMinutes=rolling===null?null:Math.round(rolling*60);
    const recentTotal=rolling===null?null:total+rolling*remaining;
    const average=pace===null||pace>1.02?null:Math.round(clamp(pace,0,1)*60);
    const paceColor=x=>x===null?'white':needed===0||x>=Math.ceil(required)?'#8cf0a8':Math.ceil(required)-x<=5?'#ffc16b':'#ff8989';
    const projectionColor=x=>x===null?'white':x>=target?'#8cf0a8':'#ffb0a0';
    $('currentPace').textContent=recentMinutes===null?'—':recentMinutes+' min/h';
    $('currentPace').style.color=paceColor(recentMinutes);
    $('recentPace').textContent=average===null?'— avg':average+' min/h avg';
    $('recentPace').style.color=paceColor(average);
    $('prediction').textContent=recentTotal===null?'—':fmt(recentTotal);
    $('prediction').style.color=projectionColor(recentTotal);
    $('recentPrediction').textContent=predicted===null?'— avg':fmt(predicted)+' avg';
    $('recentPrediction').style.color=projectionColor(predicted);
    $('predictionNote').textContent=rolling===null?'Collecting last-hour data':'';
    $('requiredPace').textContent=needed===0?'Done':required>60?'Impossible':Math.ceil(required)+' min/h';
    $('requiredPace').style.color=colorF;$('feasibility').textContent=label;$('feasibility').style.color=colorF;
  }
  function renderStatus(sample){
    if(!panel)return;
    const status=!storageOK?'Storage unavailable':!sample?'Timer or mode not detected':sample.mode==='break'?'Break · Not counting':sample.running?'Focus timer running':startAt===null?'Waiting for first study session':'Focus timer paused';
    const el=panel.$('status');
    const warning=!storageOK||!sample;
    el.textContent=warning?status+(importNote?' · '+importNote:''):importNote;
    el.hidden=!el.textContent;
  }
  function tick(){
    const today=dayKey(new Date());if(today!==day){day=today;total=0;startAt=null;previous=null;recent={};lastRender=-1;reportSeen=false;importNote='';}
    hideHeader();
    const found=locate();
    if(found?.box&&(!panel||!panel.host.isConnected))build(found.box);
    if(found?.box&&found.timer){compactTimer(found.box,found.timer);tidyTasks(found.box);}
    hideNativeProgress();
    const sample=found?.sample||null;
    if(startAt===null&&sample?.mode==='focus'&&sample.running){startAt=clock();lastRender=-1;}
    const added=credit(previous,sample);
    if(startAt!==null)recordRecent(previous,sample,added);
    pruneRecent(Date.now());
    total+=added;previous=sample;importReport(sample);save();renderStatus(sample);
    const minute=Math.floor(Date.now()/60000);if(minute!==lastRender&&panel){render();lastRender=minute;}
  }
  function run(){tick();setInterval(tick,1000);document.addEventListener('visibilitychange',tick);}
  if(navigator.locks?.request){navigator.locks.request(KEY,{ifAvailable:true},lock=>{if(!lock)return;run();return new Promise(()=>{});}).catch(run);}else run();
})();
