"use strict";
const $=id=>document.getElementById(id);
const D=window.SPLAT_DATA;
const store={
  get(k,f){try{const v=localStorage.getItem("splatlog."+k);return v?JSON.parse(v):f}catch(e){return f}},
  set(k,v){localStorage.setItem("splatlog."+k,JSON.stringify(v))}
};
let events=[];           // {t,type,conf,basis,manual}
let samples=[];          // {t,ally,enemy,special} alive counts + gauge ratio
let currentId=null;
const EVENT_TYPES=["キル","デス","復帰","スペシャル使用","スペシャル使用候補","SP満タン","味方デス推定","敵デス推定","マップ開始","マップ終了","メモ"];
const fmt=t=>{t=Math.max(0,Math.round(t));return Math.floor(t/60)+":"+String(t%60).padStart(2,"0")};
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

// ---- tabs ----
$("tabs").addEventListener("click",e=>{
  const b=e.target.closest("button[data-tab]");if(!b)return;
  document.querySelectorAll("#tabs button").forEach(x=>x.classList.toggle("active",x===b));
  document.querySelectorAll(".tab").forEach(x=>x.classList.toggle("active",x.id==="tab-"+b.dataset.tab));
  if(b.dataset.tab==="matches")renderMatches();
  if(b.dataset.tab==="summary")renderSummary();
});

// ---- modals (all text/number input happens in a modal) ----
function openModal(id){const m=$(id);m.hidden=false;const f=m.querySelector("input,select,textarea");if(f)f.focus()}
function closeModal(el){el.closest(".modal").hidden=true;renderAll()}
document.querySelectorAll("[data-open-modal]").forEach(b=>b.addEventListener("click",()=>openModal(b.dataset.openModal)));
document.querySelectorAll("[data-close-modal]").forEach(b=>b.addEventListener("click",()=>closeModal(b)));
document.querySelectorAll(".modal").forEach(m=>m.addEventListener("click",e=>{if(e.target===m){m.hidden=true;renderAll()}}));
document.addEventListener("keydown",e=>{if(e.key==="Escape")document.querySelectorAll(".modal").forEach(m=>m.hidden=true)});

// ---- selects / datalist ----
for(const r of D.rules)$("rule").insertAdjacentHTML("beforeend",`<option>${esc(r)}</option>`);
for(const s of D.stages){$("stage").insertAdjacentHTML("beforeend",`<option>${esc(s)}</option>`);$("noteStage").insertAdjacentHTML("beforeend",`<option>${esc(s)}</option>`)}
for(const w of D.weapons)$("weaponList").insertAdjacentHTML("beforeend",`<option value="${esc(w[0])}">`);
for(const r of D.rules){$("ruleRule").insertAdjacentHTML("beforeend",`<option>${esc(r)}</option>`);$("noteRule").insertAdjacentHTML("beforeend",`<option>${esc(r)}</option>`)}
for(const s of D.stages)$("ruleStage").insertAdjacentHTML("beforeend",`<option>${esc(s)}</option>`);
const PS_FIELDS=[["kills","キル"],["deaths","デス"],["assists","アシスト"],["specials","SP"],["paint","塗り"]];
$("personalStats").innerHTML=["ally","enemy"].map(team=>[1,2,3,4].map(s=>
  `<div class="psRow"><span>${team==="ally"?"味方":"敵"}スロット${s}</span>${PS_FIELDS.map(([f,label])=>
  `<input id="ps-${team}${s}-${f}" type="number" min="0" placeholder="${label}" aria-label="${team==="ally"?"味方":"敵"}スロット${s} ${label}">`).join("")}</div>`).join("")).join("");
function personalStatsData(){const o={};for(const team of["ally","enemy"])for(let s=1;s<=4;s++){o[team+s]={};
  for(const[f]of PS_FIELDS)o[team+s][f]=$(`ps-${team}${s}-${f}`).value}return o}
function setPersonalStats(o){if(!o)return;for(const team of["ally","enemy"])for(let s=1;s<=4;s++)
  for(const[f]of PS_FIELDS){const el=$(`ps-${team}${s}-${f}`);if(el)el.value=(o[team+s]||{})[f]||""}}
function roleOf(name){const over=store.get("roles",{});if(over[name])return over[name];const w=D.weapons.find(w=>w[0]===name);return w?w[1]:""}
$("weapon").addEventListener("input",()=>{const r=roleOf($("weapon").value.trim());$("weaponInfo").textContent=r?`役割タグ: ${r}（初期値は作成者入力、入力タブで変更可）`:""});

$("sensitivity").addEventListener("input",()=>$("sensitivityVal").textContent=$("sensitivity").value+"%");
$("hudOverlay").addEventListener("change",()=>{
  const box=$("hudBoxes");box.hidden=!$("hudOverlay").checked;
  if(box.hidden)return;
  const pct=(x,y,w,h,cls)=>`<i class="${cls}" style="left:${x/1280*100}%;top:${y/720*100}%;width:${w/1280*100}%;height:${h/720*100}%"></i>`;
  box.innerHTML=[372,437,502,567].map(x=>pct(x-24,20,48,42,"")).join("")
    +[712,777,842,907].map(x=>pct(x-24,20,48,42,"enemy")).join("")
    +pct(1160,0,120,110,"special");
});

// ---- video load ----
const video=$("video");
function loadFile(f){if(!f)return;video.src=URL.createObjectURL(f);$("status").textContent=`読み込みました: ${f.name}（動画は送信されません）`}
$("file").addEventListener("change",e=>loadFile(e.target.files[0]));
const drop=$("drop");
drop.addEventListener("click",()=>$("file").click());
for(const ev of["dragover","dragenter"])drop.addEventListener(ev,e=>{e.preventDefault();drop.classList.add("over")});
for(const ev of["dragleave","drop"])drop.addEventListener(ev,e=>{e.preventDefault();drop.classList.remove("over")});
drop.addEventListener("drop",e=>loadFile(e.dataTransfer.files[0]));

// ---- analysis ----
// HUD coordinates are 1280x720 based, from prior validation:
// ally icon centers x=372/437/502/567, enemy x=712/777/842/907, y=24..58.
const CENTERS_X=[372,437,502,567,712,777,842,907];
function seek(t){return new Promise((res,rej)=>{const to=setTimeout(()=>res(),3000);
  video.addEventListener("seeked",function h(){clearTimeout(to);video.removeEventListener("seeked",h);res()});
  video.currentTime=t;})}
// v2 detection (ported from validated hosted version):
// slot signal = triangle-mask gray+0.3*dark, averaged with top-half mask,
// baseline = median at Go+0.5..6s, hi/lo hysteresis + 3-sample sustain,
// map freeze + all-slot freeze, Finish exclusion via segment detection.
// Segment detection: timer-box dark ratio HUD presence, gaps merged,
// start refined by last >=2s HUD absence in first 40s. Go = start+3s.
const TRI_MASKS=CENTERS_X.map(cx=>{
  const tri=[],top=[];
  for(let y=24;y<59;y++){
    const hw=6+(y-24)*(20/34);
    for(let x=Math.round(cx-hw);x<=Math.round(cx+hw);x++){
      tri.push(y*1280+x); if(y<40)top.push(y*1280+x);
    }
  }
  return{tri,top};
});
const MAP_CIRCLE=[];
for(let y=0;y<110;y++)for(let x=0;x<1280;x++)
  if((x-45)**2+(y-60)**2<38**2)MAP_CIRCLE.push(y*1280+x);
const SP_RING=[];
for(let y=0;y<160;y++)for(let x=1100;x<1280;x++){
  const d2=(x-1188)**2+(y-80)**2;
  if(d2>=34**2&&d2<=58**2)SP_RING.push(y*1280+x);
}
function frameFeatures(ctx){
  const img=ctx.getImageData(0,0,1280,720).data;
  const n=1280*720;
  const gray=new Float32Array(n),dark=new Float32Array(n),sat=new Float32Array(n);
  for(let i=0;i<n;i++){
    const r=img[i*4],g=img[i*4+1],b=img[i*4+2];
    const mx=Math.max(r,g,b),mn=Math.min(r,g,b);
    const s=mx>0?(mx-mn)/mx:0;
    sat[i]=s;
    gray[i]=(mx>=80&&mx<=190&&s<0.25)?1:0;
    dark[i]=mx<60?1:0;
  }
  const mean=(arr,idx)=>{let sum=0;for(const i of idx)sum+=arr[i];return sum/idx.length};
  const slots=TRI_MASKS.map(m=>({
    gray:mean(gray,m.tri),dark:mean(dark,m.tri),sat:mean(sat,m.tri),
    topGray:mean(gray,m.top),topDark:mean(dark,m.top)
  }));
  let mapBlack=0,mapWhite=0;
  for(const i of MAP_CIRCLE){
    const r=img[i*4],g=img[i*4+1],b=img[i*4+2];
    if(Math.max(r,g,b)<40)mapBlack++;
    if(Math.min(r,g,b)>180&&sat[i]<0.2)mapWhite++;
  }
  let timerDark=0,timerN=0;
  for(let y=10;y<55;y++)for(let x=580;x<700;x++){timerN++;if(dark[y*1280+x])timerDark++}
  let spY=0,spW=0,spD=0;
  for(const i of SP_RING){
    const r=img[i*4],g=img[i*4+1],b=img[i*4+2];
    if(r>170&&g>140&&b<130)spY++;
    if(Math.min(r,g,b)>180&&sat[i]<0.2)spW++;
    if(Math.max(r,g,b)<60)spD++;
  }
  return{slots,mapBlack:mapBlack/MAP_CIRCLE.length,mapWhite:mapWhite/MAP_CIRCLE.length,
    timerDark:timerDark/timerN,
    sp:{y:spY/SP_RING.length,w:spW/SP_RING.length,d:spD/SP_RING.length}};
}
function detectSegments(rows,step){
  const hud=rows.map(r=>r.timerDark>0.15&&r.timerDark<0.85);
  const segs=[];let start=null,last=null;
  for(let i=0;i<rows.length;i++){
    if(hud[i]){if(start===null)start=i;last=i}
    else if(start!==null&&i-last>Math.round(4/step)){segs.push([start,last]);start=null}
  }
  if(start!==null)segs.push([start,last]);
  const out=[];
  for(const[a,b]of segs){
    if(rows[b].t-rows[a].t<45)continue;
    let run=0,newA=a;
    for(let i=a;i<Math.min(b,a+Math.round(40/step));i++){
      if(!hud[i]){run++;if(run>=Math.round(2/step))newA=i+1}else run=0;
    }
    out.push({start:rows[newA].t,end:rows[b].t,go:rows[newA].t+3,finish:rows[b].t});
  }
  return out;
}
const median=arr=>{const s=[...arr].sort((x,y)=>x-y);return s.length?s[Math.floor(s.length/2)]:0};
function analyzeSegment(rows,seg,segIndex,step){
  const segRows=rows.filter(r=>r.t>=seg.go-0.5&&r.t<=seg.finish);
  const baseRows=rows.filter(r=>r.t>=seg.go+0.5&&r.t<=seg.go+6);
  if(!segRows.length||!baseRows.length)return{events:[],samples:[]};
  const base=[];
  for(let sl=0;sl<8;sl++)base.push({
    gray:median(baseRows.map(r=>r.slots[sl].gray)),
    dark:median(baseRows.map(r=>r.slots[sl].dark)),
    sat:median(baseRows.map(r=>r.slots[sl].sat)),
    topGray:median(baseRows.map(r=>r.slots[sl].topGray)),
    topDark:median(baseRows.map(r=>r.slots[sl].topDark))
  });
  const signals=segRows.map(r=>r.slots.map((s,sl)=>{
    const tri=(s.gray-base[sl].gray)+0.3*(s.dark-base[sl].dark);
    const top=(s.topGray-base[sl].topGray)+0.3*(s.topDark-base[sl].topDark);
    return(tri+top)/2;
  }));
  const sens=parseFloat($("sensitivity").value)/100;
  const deaths=[[],[],[],[],[],[],[],[]],resp=[[],[],[],[],[],[],[],[]];
  const aliveState=segRows.map(()=>Array(8).fill(true));
  for(let sl=0;sl<8;sl++){
    const hi=Math.min(0.32,Math.max(0.15,0.32-0.05*Math.max(base[sl].sat-0.5,0)))/sens;
    const lo=0.08/sens;
    let cur="alive",rs=null,rst=null,rl=0;
    for(let k=0;k<segRows.length;k++){
      aliveState[k][sl]=cur==="alive";
      const r=segRows[k];
      const frozen=(r.mapBlack>0.55&&r.mapWhite>0.03)||median(signals[k])>0.35;
      if(frozen)continue;
      const v=signals[k][sl];
      const st=v>hi?"dead":(v<lo?"alive":null);
      if(st===null)continue;
      if(st===rs)rl++;else{rs=st;rst=r.t;rl=1}
      if(rl===Math.max(1,Math.round(1.5/step))&&rs!==cur){
        (rs==="dead"?deaths:resp)[sl].push(rst);cur=rs;
      }
    }
  }
  const ev=[];
  const segLabel=segIndex>0?`試合${segIndex+1} `:"";
  deaths.forEach((list,sl)=>list.forEach(t=>ev.push({t,
    type:sl<4?"味方デス推定":"敵デス推定",slot:(sl%4)+1,conf:"中",
    basis:`${segLabel}イカランプ三角信号 スロット${(sl%4)+1}（v2推定）`})));
  resp.forEach((list,sl)=>{if(sl<4)list.forEach(t=>ev.push({t,type:"復帰",slot:sl+1,
    conf:"中",basis:`${segLabel}イカランプ三角信号 スロット${sl+1}（v2推定）`}))});
  // special v2: white interval + discharge + start guard + B candidate
  const allyDeathTimes=deaths.slice(0,4).flat().sort((x,y)=>x-y);
  let whiteStart=null,lastYellowHigh=null,yellowFullSince=null;
  for(let i=0;i<segRows.length;i++){
    const r=segRows[i],{y,w,d}=r.sp;
    if(y>=0.20)lastYellowHigh=r.t;
    const mapflag=r.mapBlack>0.55&&r.mapWhite>0.03;
    if(y>=0.30&&y<=0.45&&!mapflag){
      if(yellowFullSince===null)yellowFullSince=r.t;
    }else if(y<0.28){
      if(yellowFullSince!==null&&r.t-yellowFullSince>=0.5&&whiteStart===null){
        const nxt=segRows.slice(i,i+Math.round(2.5/step)+1);
        if(nxt.some(x=>x.sp.d>=0.75&&x.sp.y<0.15))
          ev.push({t:r.t,type:"スペシャル使用",conf:"中",basis:`${segLabel}黄色満タンからの排出（v2推定）`});
      }
      yellowFullSince=null;
    }
    if(whiteStart===null&&w>=0.12&&!mapflag){
      if(lastYellowHigh!==null&&r.t-lastYellowHigh<=60){
        whiteStart=r.t;
        ev.push({t:r.t,type:"SP満タン",conf:"中",basis:`${segLabel}ゲージ白色化（v2推定）`});
      }
    }else if(whiteStart!==null&&w<0.08&&!mapflag){
      const whiteDur=r.t-whiteStart;
      const bCandidate=whiteDur<5&&allyDeathTimes.some(dt=>dt>=whiteStart&&dt<=whiteStart+5);
      const nxt=segRows.slice(i,i+Math.round(2.5/step)+1);
      let discharged=nxt.some(x=>x.sp.d>=0.75&&x.sp.y<0.15);
      if(!discharged&&!bCandidate){
        const win=segRows.slice(i,i+Math.round(10/step)+1);
        if(win.length&&Math.max(...win.slice(0,3).map(x=>x.sp.y))>=0.28
           &&Math.min(...win.map(x=>x.sp.y))<=0.12)discharged=true;
      }
      if(discharged)ev.push({t:r.t,type:"スペシャル使用",conf:"中",basis:`${segLabel}白色区間終了後の排出確認（v2推定）`});
      else if(bCandidate)ev.push({t:whiteStart,type:"スペシャル使用候補",conf:"低",
        basis:`${segLabel}満タン直後のデス。発動直後デス候補（要確認）`});
      whiteStart=null;
    }
  }
  const samplesOut=segRows.map((r,k)=>({t:r.t,
    ally:aliveState[k].slice(0,4).filter(Boolean).length,
    enemy:aliveState[k].slice(4).filter(Boolean).length,
    allySlots:aliveState[k].slice(0,4),enemySlots:aliveState[k].slice(4),
    special:r.sp.y}));
  return{events:ev,samples:samplesOut};
}
$("analyzeBtn").addEventListener("click",async()=>{
  if(!video.src){$("status").textContent="先に動画を読み込んでください。サンプルでも操作を確認できます。";return}
  if(!isFinite(video.duration)||video.duration<=0){$("status").textContent="動画の長さを取得できませんでした。再生できるか確認してください。";return}
  const step=parseFloat($("interval").value),dur=video.duration;
  const canvas=document.createElement("canvas");canvas.width=1280;canvas.height=720;
  const ctx=canvas.getContext("2d",{willReadFrequently:true});
  const rows=[];$("progress").hidden=false;$("analyzeBtn").disabled=true;
  try{
    for(let t=0;t<=dur;t+=step){
      await seek(Math.min(t,dur-0.05));
      ctx.drawImage(video,0,0,1280,720);
      const f=frameFeatures(ctx);f.t=t;rows.push(f);
      $("progress").value=t/dur;$("status").textContent=`解析中… ${fmt(t)} / ${fmt(dur)}`;
    }
  }finally{$("progress").hidden=true;$("analyzeBtn").disabled=false}
  const segs=detectSegments(rows,step);
  events=[];samples=[];
  if(!segs.length){
    $("status").textContent="試合区間を検出できませんでした。HUDが映っている通常プレイ映像か確認してください。";
    renderAll();return;
  }
  segs.forEach((seg,i)=>{
    const res=analyzeSegment(rows,seg,i,step);
    events.push(...res.events);samples.push(...res.samples);
  });
  events.sort((a,b)=>a.t-b.t);
  $("status").textContent=`解析完了: 試合区間 ${segs.length}件（${segs.map(s=>fmt(s.go)+"〜"+fmt(s.finish)).join("、")}）、候補 ${events.length} 件（v2推定）。サマリーとタイムラインで確認・修正できます。`;
  renderAll();
});

// ---- sample ----
$("sampleBtn").addEventListener("click",()=>{
  samples=[];events=[];
  const allySeq=[4,4,3,3,2,3,4,4,3,2,2,3,4,3,3,4,4,4,3,4];
  const enemySeq=[4,3,3,2,2,3,3,2,2,3,4,4,3,2,1,2,3,3,2,2];
  for(let i=0;i<20;i++)samples.push({t:i*15,ally:allySeq[i],enemy:enemySeq[i],special:i===7?0.3:i===8?0.02:0.08});
  events=[
    {t:45,type:"味方デス推定",slot:2,conf:"サンプル",basis:"サンプルデータ"},
    {t:75,type:"デス",conf:"サンプル",basis:"サンプルデータ"},
    {t:90,type:"復帰",conf:"サンプル",basis:"サンプルデータ"},
    {t:105,type:"SP満タン",conf:"サンプル",basis:"サンプルデータ"},
    {t:120,type:"スペシャル使用",conf:"サンプル",basis:"サンプルデータ"},
    {t:180,type:"キル",conf:"サンプル",basis:"サンプルデータ"},
    {t:225,type:"デス",conf:"サンプル",basis:"サンプルデータ"},
    {t:240,type:"復帰",conf:"サンプル",basis:"サンプルデータ"}];
  $("status").textContent="サンプル試合を読み込みました（実測データではありません）。";
  renderAll();
});
$("clearBtn").addEventListener("click",()=>{events=[];samples=[];currentId=null;$("status").textContent="編集内容をクリアしました。";renderAll()});

// ---- summary / situation ----
function situationSeries(){
  // momentum: alive diff 15s moving average; state: count lead if entered. Estimate, not win rate.
  const lead=parseFloat($("countLead").value);
  return samples.map((s,i)=>{
    const win=samples.filter(x=>Math.abs(x.t-s.t)<=7.5);
    const diff=win.reduce((a,x)=>a+(x.ally-x.enemy),0)/Math.max(1,win.length);
    let score=50+diff*11;
    if(isFinite(lead))score+=22*Math.tanh(lead/35)*(0.5+0.5*(samples.length>1?i/(samples.length-1):0));
    return{t:s.t,score:Math.max(2,Math.min(98,score)),diff};
  });
}
function renderSummary(){
  const el=$("summaryBody");
  if(!events.length&&!samples.length){el.innerHTML='<p class="muted">まだ解析結果がありません。解析タブで動画を解析するか、サンプルを読み込んでください。</p>';return}
  const count=ty=>events.filter(e=>e.type===ty).length;
  const deaths=events.filter(e=>e.type==="デス");
  const respawns=events.filter(e=>e.type==="復帰");
  let quick=0;for(const r of respawns)if(deaths.some(d=>d.t>r.t&&d.t-r.t<=15))quick++;
  const series=situationSeries();
  const avg=series.length?series.reduce((a,s)=>a+s.score,0)/series.length:null;
  let chart="";
  if(series.length>1){
    const maxT=series[series.length-1].t||1;
    const pts=series.map(s=>`${(s.t/maxT*100).toFixed(1)},${(100-s.score).toFixed(1)}`).join(" ");
    chart=`<h3>戦況の推定推移（勝率ではありません）</h3>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="戦況スコア推移">
      <line x1="0" y1="50" x2="100" y2="50" stroke="#30384f"/><polyline points="${pts}" fill="none" stroke="#d7e94a" stroke-width="1.6"/></svg>
      <p class="muted">人数差（15秒移動平均）${isFinite(parseFloat($("countLead").value))?"＋カウントリード":""}から推定。平均 ${avg.toFixed(0)}%（50%が互角の目安）。</p>`;
  }
  const tips=[];
  if(respawns.length&&quick) tips.push(`復帰後15秒以内の再デス候補が ${quick} 回あります。復帰直後の進路を確認しましょう。`);
  if(count("SP満タン")>count("スペシャル使用")) tips.push("満タンのまま終わった区間があります。抱え落ちかどうか、タイムラインで確認しましょう。");
  if(count("味方デス推定")>count("敵デス推定")) tips.push("味方デス推定が敵より多い試合です。人数不利の場面を場面ラベルに残すと振り返りやすくなります。");
  if(!tips.length)tips.push("目立つ偏りは検出されませんでした。転換点だと思う場面にラベルを付けてみてください。");
  const slotCount=(type,s)=>events.filter(e=>e.type===type&&e.slot===s).length;
  const slotRow=(label,type)=>`<div class="item"><span><b>${label}</b></span><span>${[1,2,3,4].map(s=>`スロット${s}: ${slotCount(type,s)}`).join(" ／ ")} ／ 合計 ${count(type)}</span></div>`;
  const adv=samples.length?Math.round(samples.filter(s=>s.ally>s.enemy).length/samples.length*100):null;
  const dis=samples.length?Math.round(samples.filter(s=>s.ally<s.enemy).length/samples.length*100):null;
  const resultVals=[["キル数","kills"],["デス数","deaths"],["アシスト数","assists"],["スペシャル回数","specials"],["塗りポイント","paint"],["カウント（味方）","countAlly"],["カウント（敵）","countEnemy"]]
    .filter(([,id])=>$(id).value!=="").map(([label,id])=>`${label} ${esc($(id).value)}`).join(" ／ ");
  el.innerHTML=`
    <div class="stats">
      <div class="stat"><b>${count("デス")}</b>自分のデス（手入力・修正分）</div>
      <div class="stat"><b>${count("キル")}</b>キル（手入力分）</div>
      <div class="stat"><b>${count("味方デス推定")}</b>味方デス推定（全体）</div>
      <div class="stat"><b>${count("敵デス推定")}</b>敵デス推定（全体）</div>
      <div class="stat"><b>${count("復帰")}</b>復帰推定</div>
      <div class="stat"><b>${count("スペシャル使用")}</b>スペシャル使用（推定）</div>
      <div class="stat"><b>${count("スペシャル使用候補")}</b>スペシャル使用候補（要確認）</div>
      <div class="stat"><b>${count("SP満タン")}</b>SP満タン到達候補</div>
      <div class="stat"><b>${avg===null?"—":avg.toFixed(0)+"%"}</b>戦況推定の平均</div>
      <div class="stat"><b>${adv===null?"—":adv+"%"}</b>人数有利だった時間割合（推定）</div>
      <div class="stat"><b>${dis===null?"—":dis+"%"}</b>人数不利だった時間割合（推定）</div>
    </div>
    <h3>個人別デス推定（スロット別）</h3>
    ${slotRow("味方","味方デス推定")}
    ${slotRow("敵","敵デス推定")}
    <p class="muted">スロットは上部アイコンの左からの位置です。個人の特定はしていません。</p>
    ${resultVals?`<h3>リザルト確定値（手入力）</h3><p>${resultVals}</p>`:""}
    ${compositionHtml()}
    ${personalStatsHtml()}
    ${knowledgeHtml()}
    ${chart}
    <h3>改善ポイント候補</h3><ul>${tips.map(t=>`<li>${esc(t)}</li>`).join("")}</ul>
    <p class="muted">推定と確定は分けて表示しています。リザルトの確定値は静的版では手入力のみです。</p>`;
}

function compositionHtml(){
  const ally=[1,2,3,4].map(s=>$("allyWeapon"+s).value.trim());
  const enemy=[1,2,3,4].map(s=>$("enemyWeapon"+s).value.trim());
  if(!ally.some(Boolean)&&!enemy.some(Boolean))return "";
  const row=(label,arr)=>`<div class="item"><span><b>${label}</b></span><span>${arr.map((w,i)=>`スロット${i+1}: ${esc(w||"未入力")}${w&&roleOf(w)?`（${esc(roleOf(w))}）`:""}`).join(" ／ ")}</span></div>`;
  const self=$("selfSlot").value;
  return `<h3>編成</h3>${row("味方",ally)}${row("敵",enemy)}${self?`<p class="muted">自分のスロット: ${esc(self)}（味方スロット${esc(self)}のデス推定 ${events.filter(e=>e.type==="味方デス推定"&&e.slot==self).length}回）</p>`:""}`;
}
function personalStatsHtml(){
  const o=personalStatsData();
  const rows=["ally","enemy"].flatMap(team=>[1,2,3,4].map(s=>{
    const v=o[team+s];if(!Object.values(v).some(x=>x!==""))return "";
    const w=$(team+"Weapon"+s).value.trim();
    return `<div class="item"><span><b>${team==="ally"?"味方":"敵"}スロット${s}</b> ${esc(w)}</span><span>キル ${esc(v.kills||"—")} ／ デス ${esc(v.deaths||"—")} ／ アシスト ${esc(v.assists||"—")} ／ SP ${esc(v.specials||"—")} ／ 塗り ${esc(v.paint||"—")}</span></div>`;
  })).filter(Boolean);
  return rows.length?`<h3>個人別成績（リザルト確定値・手入力）</h3>${rows.join("")}`:"";
}
function knowledgeHtml(){
  const rules=store.get("rules",[]).filter(r=>r.enabled!==false)
    .filter(r=>(!r.rule||r.rule===$("rule").value)&&(!r.stage||r.stage===$("stage").value));
  const notes=store.get("notes",[]).filter(n=>n.stage===$("stage").value&&(!n.rule||n.rule===$("rule").value));
  const crit=store.get("specialCriteria",{});
  const critRows=Object.entries(crit).filter(([,v])=>v.weight||v.style)
    .map(([name,v])=>`<div class="item"><span><b>${esc(name)}</b></span><span>抱え落ち: ${esc(v.weight||"未設定")} ／ 志向: ${esc(v.style||"未設定")}</span></div>`);
  let html="";
  if(rules.length)html+=`<h3>知識ルール（この試合に一致）</h3>`+rules.map(r=>`<div class="item"><span><b>${esc(r.cond)}</b> → ${esc(r.action)}</span><span class="muted">${esc([r.alive,r.rule,r.stage,r.special,r.time].filter(Boolean).join(" / "))}</span></div>`).join("");
  if(notes.length)html+=`<h3>ステージ注意点（この試合に一致）</h3>`+notes.map(n=>`<div class="item"><span><b>${esc(n.category||"その他")}</b> ${esc(n.text)}</span></div>`).join("");
  if(critRows.length)html+=`<h3>スペシャル評価基準（設定済み）</h3>`+critRows.join("");
  const unknown=samples.filter(s=>s.ally===0&&s.enemy===0).length;
  if(samples.length)html+=`<p class="muted">不明区間（味方・敵とも生存表示を検出できなかったサンプル）: ${unknown}件 / ${samples.length}件。開始・リザルト・マップ画面などが含まれます。</p>`;
  return html;
}

// ---- timeline ----
for(const ty of EVENT_TYPES)$("eventType").insertAdjacentHTML("beforeend",`<option>${esc(ty)}</option>`);
$("addEventBtn").addEventListener("click",()=>{
  events.push({t:parseFloat($("eventTime").value)||0,type:$("eventType").value,conf:"手入力",basis:"手動追加",manual:true});
  events.sort((x,y)=>x.t-y.t);$("eventModal").hidden=true;renderAll();
});
function renderEvents(){
  $("eventCount").textContent=events.length?`（${events.length}件）`:"";
  $("events").innerHTML=events.length?events.map((e,i)=>`
    <div class="event"><span><button data-seek="${e.t}">${fmt(e.t)}</button> <b>${esc(e.type)}</b>
    <span class="conf">確度: ${esc(e.conf||"—")}</span> <span class="muted">${esc(e.basis||"")}</span></span>
    <span>
      <button data-verdict="${i}|正しい" class="${e.verdict==="正しい"?"active":""}">正しい</button>
      <button data-verdict="${i}|誤検出" class="${e.verdict==="誤検出"?"active":""}">誤検出</button>
      <button data-verdict="${i}|判断できない" class="${e.verdict==="判断できない"?"active":""}">判断できない</button>
      <button data-del="${i}">削除</button>
    </span></div>`).join("")
    :'<p class="muted">イベントはまだありません。解析するか、手動で追加できます。</p>';
  $("events").querySelectorAll("[data-seek]").forEach(b=>b.addEventListener("click",()=>{video.currentTime=parseFloat(b.dataset.seek);video.play().catch(()=>{})}));
  $("events").querySelectorAll("[data-del]").forEach(b=>b.addEventListener("click",()=>{events.splice(+b.dataset.del,1);renderAll()}));
  $("events").querySelectorAll("[data-verdict]").forEach(b=>b.addEventListener("click",()=>{
    const[i,v]=b.dataset.verdict.split("|");
    events[+i].verdict=events[+i].verdict===v?"":v;renderAll();
  }));
}

// ---- matches ----
function matchData(){return{id:currentId||Date.now(),savedAt:new Date().toISOString(),
  result:$("result").value,rule:$("rule").value,stage:$("stage").value,weapon:$("weapon").value.trim(),
  countLead:$("countLead").value,kills:$("kills").value,deaths:$("deaths").value,assists:$("assists").value,specials:$("specials").value,paint:$("paint").value,countAlly:$("countAlly").value,countEnemy:$("countEnemy").value,memo:$("memo").value,mode:$("mode").value,selfSlot:$("selfSlot").value,
  allyWeapons:[1,2,3,4].map(s=>$("allyWeapon"+s).value.trim()),
  enemyWeapons:[1,2,3,4].map(s=>$("enemyWeapon"+s).value.trim()),
  personalStats:personalStatsData(),duration:video.duration&&isFinite(video.duration)?Math.round(video.duration):null,
  events,samples}}
$("saveBtn").addEventListener("click",()=>{
  const list=store.get("matches",[]);const m=matchData();currentId=m.id;
  const i=list.findIndex(x=>x.id===m.id);if(i>=0)list[i]=m;else list.unshift(m);
  store.set("matches",list);$("status").textContent="このブラウザに保存しました。";renderMatches();
});
function renderMatches(){
  const list=store.get("matches",[]);
  $("matchCount").textContent=list.length?`(${list.length})`:"";
  const wins=list.filter(m=>m.result==="勝ち").length,losses=list.filter(m=>m.result==="負け").length;
  const ev=(m,ty)=>(m.events||[]).filter(e=>e.type===ty).length;
  const avg=(arr)=>arr.length?(arr.reduce((x,y)=>x+y,0)/arr.length):null;
  const fmtAvg=(v,d=1)=>v===null?"—":v.toFixed(d);
  const winRate=(wins+losses)?Math.round(wins/(wins+losses)*100)+"%":"—";
  const avgDeaths=avg(list.map(m=>ev(m,"デス")));
  const avgAlly=avg(list.map(m=>ev(m,"味方デス推定")));
  const avgEnemy=avg(list.map(m=>ev(m,"敵デス推定")));
  const avgSpecial=avg(list.map(m=>ev(m,"スペシャル使用")));
  // disadvantage death rate / quick re-death rate from samples+events
  let disDeaths=0,totalDeaths=0,quick=0,respawns=0;
  for(const m of list){
    const samples=m.samples||[];
    for(const e of(m.events||[])){
      if(e.type==="デス"){totalDeaths++;
        const near=samples.reduce((best,s)=>Math.abs(s.t-e.t)<Math.abs((best||{t:1e9}).t-e.t)?s:best,null);
        if(near&&near.ally<near.enemy)disDeaths++;}
      if(e.type==="復帰"){respawns++;
        if((m.events||[]).some(d=>d.type==="デス"&&d.t>e.t&&d.t-e.t<=15))quick++;}
    }
  }
  const group=(key)=>{
    const g={};for(const m of list){const k=m[key]||"未入力";g[k]=g[k]||{n:0,w:0,l:0,deaths:0};
      g[k].n++;if(m.result==="勝ち")g[k].w++;if(m.result==="負け")g[k].l++;g[k].deaths+=ev(m,"デス")}
    return Object.entries(g).map(([k,v])=>`<div class="item"><span><b>${esc(k)}</b></span><span>${v.n}試合 ／ ${v.w}勝${v.l}敗 ／ 勝率 ${(v.w+v.l)?Math.round(v.w/(v.w+v.l)*100)+"%":"—"} ／ 平均デス ${(v.deaths/v.n).toFixed(1)}</span></div>`).join("");
  };
  const slotAvg=[1,2,3,4].map(s=>fmtAvg(avg(list.map(m=>(m.events||[]).filter(e=>e.type==="味方デス推定"&&e.slot===s).length))));
  const deathTrend=list.slice().reverse().map(m=>ev(m,"デス")).join(" → ");
  $("trend").innerHTML=list.length?`
    <div class="stats">
      <div class="stat"><b>${list.length}</b>保存試合数</div>
      <div class="stat"><b>${wins}勝 ${losses}敗</b>勝敗（入力分のみ）</div>
      <div class="stat"><b>${winRate}</b>勝率（入力分のみ）</div>
      <div class="stat"><b>${fmtAvg(avgDeaths)}</b>平均デス（手入力・修正分）</div>
      <div class="stat"><b>${fmtAvg(avgAlly)}</b>味方デス推定の平均</div>
      <div class="stat"><b>${fmtAvg(avgEnemy)}</b>敵デス推定の平均</div>
      <div class="stat"><b>${fmtAvg(avgSpecial)}</b>スペシャル使用候補の平均</div>
      <div class="stat"><b>${totalDeaths?Math.round(disDeaths/totalDeaths*100)+"%":"—"}</b>人数不利デス率（推定・母数${totalDeaths}）</div>
      <div class="stat"><b>${respawns?Math.round(quick/respawns*100)+"%":"—"}</b>復帰直後デス率（母数${respawns}）</div>
    </div>
    <h3>ルール別</h3>${group("rule")}
    <h3>ステージ別</h3>${group("stage")}
    <h3>使用ブキ別</h3>${group("weapon")}
    <h3>味方スロット位置別 平均デス推定</h3>
    <div class="item"><span>${slotAvg.map((v,i)=>`スロット${i+1}: ${v}`).join(" ／ ")}</span></div>
    <h3>デス数推移（古い順）</h3><p>${esc(deathTrend)}</p>`
    :'<p class="muted">保存済み試合はまだありません。</p>';
  $("matchList").innerHTML=list.map(m=>`<div class="item"><span><b>${esc(m.rule||"")}</b> ${esc(m.stage||"")} ${esc(m.weapon||"")} ${esc(m.result||"")}
    <span class="muted">${esc((m.savedAt||"").slice(0,10))} / イベント${(m.events||[]).length}件${m.duration?` / ${fmt(m.duration)}`:""}</span></span>
    <span><button data-open="${m.id}">開く</button> <button data-del-match="${m.id}">削除</button></span></div>`).join("");
  $("matchList").querySelectorAll("[data-open]").forEach(b=>b.addEventListener("click",()=>{
    const m=list.find(x=>x.id==b.dataset.open);if(!m)return;currentId=m.id;
    $("result").value=m.result||"";$("rule").value=m.rule||D.rules[0];$("stage").value=m.stage||D.stages[0];
    $("weapon").value=m.weapon||"";$("countLead").value=m.countLead||"";$("memo").value=m.memo||"";
      for(const id of["kills","deaths","assists","specials","paint","countAlly","countEnemy"])$(id).value=m[id]||"";
    $("selfSlot").value=m.selfSlot||"";
    [1,2,3,4].forEach(s=>{$("allyWeapon"+s).value=(m.allyWeapons||[])[s-1]||"";$("enemyWeapon"+s).value=(m.enemyWeapons||[])[s-1]||""});
    setPersonalStats(m.personalStats);
    events=m.events||[];samples=m.samples||[];renderAll();
    document.querySelector('[data-tab="summary"]').click();
  }));
  $("matchList").querySelectorAll("[data-del-match]").forEach(b=>b.addEventListener("click",()=>{
    store.set("matches",list.filter(x=>x.id!=b.dataset.delMatch));renderMatches();
  }));
}
$("exportBtn").addEventListener("click",()=>{
  const data={app:"Splat Log static",exportedAt:new Date().toISOString(),
    matches:store.get("matches",[]),labels:store.get("labels",[]),roles:store.get("roles",{}),
    rules:store.get("rules",[]),notes:store.get("notes",[]),specialCriteria:store.get("specialCriteria",{})};
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
  a.download="splatlog-export.json";a.click();URL.revokeObjectURL(a.href);
});
$("importFile").addEventListener("change",async e=>{
  const f=e.target.files[0];if(!f)return;
  try{const d=JSON.parse(await f.text());
    for(const k of["matches","labels","roles","rules","notes","specialCriteria"])if(d[k]!==undefined)store.set(k,d[k]);
    renderAll();alert("インポートしました。");
  }catch(err){alert("読み込めませんでした。Splat LogのJSONか確認してください。")}
});
$("copyAiBtn").addEventListener("click",async()=>{
  const m=matchData();
  const text=`スプラトゥーン3の試合を振り返りたいです。以下は非公式ツールSplat Logの推定イベントです（確定値ではありません）。\nルール:${m.rule} ステージ:${m.stage} ブキ:${m.weapon} 勝敗:${m.result||"不明"}\n`+
    events.map(e=>`${fmt(e.t)} ${e.type}（確度:${e.conf}）`).join("\n")+
    `\n人数差とスペシャルの使い方の観点で、確認すべき場面を3つ挙げてください。映像から分からないことは推測と明記してください。`;
  try{await navigator.clipboard.writeText(text);alert("AI相談セットをコピーしました。")}
  catch(e){prompt("コピーしてください",text)}
});

// ---- labels / roles / knowledge ----
function renderLabels(){
  const list=store.get("labels",[]);
  $("labelList").innerHTML=list.map((l,i)=>`<div class="item"><span>${fmt(l.t)} <b>${esc(l.kind)}</b> / ${esc(l.reason)} ${esc(l.memo||"")}</span><button data-del-label="${i}">削除</button></div>`).join("")||'<p class="muted">ラベルはまだありません。</p>';
  $("labelList").querySelectorAll("[data-del-label]").forEach(b=>b.addEventListener("click",()=>{
    const l=store.get("labels",[]);l.splice(+b.dataset.delLabel,1);store.set("labels",l);renderLabels()}));
}
$("addLabelBtn").addEventListener("click",()=>{
  const list=store.get("labels",[]);
  list.push({t:parseFloat($("labelTime").value)||0,kind:$("labelKind").value,reason:$("labelReason").value,memo:$("labelMemo").value});
  list.sort((a,b)=>a.t-b.t);store.set("labels",list);$("labelModal").hidden=true;renderLabels();
});
const ROLES=["前衛","前中衛","中衛","後衛"];
function renderRoles(){
  const q=$("roleSearch").value.trim();
  const rows=D.weapons.filter(w=>!q||w[0].includes(q)).slice(0,80);
  $("roleList").innerHTML=rows.map(w=>`<div class="roleRow"><span><b>${esc(w[0])}</b> <span class="muted">${esc(w[2]||"")} / ${esc(w[4]||"")} / ${esc(w[5]||"")}</span></span><span class="btns">${
    ROLES.map(r=>`<button data-role="${esc(w[0])}|${r}" class="${roleOf(w[0])===r?"active":""}">${r}</button>`).join("")}</span></div>`).join("")
    +(D.weapons.filter(w=>!q||w[0].includes(q)).length>80?'<p class="muted">検索で絞り込んでください（80件まで表示）。</p>':"");
  $("roleList").querySelectorAll("[data-role]").forEach(b=>b.addEventListener("click",()=>{
    const[name,role]=b.dataset.role.split("|");const over=store.get("roles",{});over[name]=role;store.set("roles",over);renderRoles()}));
}
$("roleSearch").addEventListener("input",renderRoles);
function renderKnowledge(){
  const rules=store.get("rules",[]),notes=store.get("notes",[]);
  $("ruleList").innerHTML=rules.map((r,i)=>`<div class="item"><span><b>${esc(r.cond)}</b> → ${esc(r.action)}${r.note?`（${esc(r.note)}）`:""}
    <span class="muted">${esc([r.alive,r.rule,r.stage,r.special,r.time].filter(Boolean).join(" / "))}${r.enabled===false?" ／ 無効":""}</span></span>
    <span><button data-toggle-rule="${i}">${r.enabled===false?"有効化":"無効化"}</button> <button data-del-rule="${i}">削除</button></span></div>`).join("")||'<p class="muted">ルールはまだありません。</p>';
  $("noteList").innerHTML=notes.map((n,i)=>`<div class="item"><span><b>${esc(n.stage)}</b>${n.rule?` / ${esc(n.rule)}`:""} / ${esc(n.category||"その他")} ${esc(n.text)}</span><button data-del-note="${i}">削除</button></div>`).join("")||'<p class="muted">注意点はまだありません。</p>';
  $("ruleList").querySelectorAll("[data-toggle-rule]").forEach(b=>b.addEventListener("click",()=>{
    const l=store.get("rules",[]);const r=l[+b.dataset.toggleRule];r.enabled=r.enabled===false?true:false;store.set("rules",l);renderKnowledge()}));
  $("ruleList").querySelectorAll("[data-del-rule]").forEach(b=>b.addEventListener("click",()=>{const l=store.get("rules",[]);l.splice(+b.dataset.delRule,1);store.set("rules",l);renderKnowledge()}));
  $("noteList").querySelectorAll("[data-del-note]").forEach(b=>b.addEventListener("click",()=>{const l=store.get("notes",[]);l.splice(+b.dataset.delNote,1);store.set("notes",l);renderKnowledge()}));
}
$("addRuleBtn").addEventListener("click",()=>{
  if(!$("ruleCond").value.trim()||!$("ruleAction").value.trim())return;
  const l=store.get("rules",[]);l.push({cond:$("ruleCond").value.trim(),action:$("ruleAction").value.trim(),
    alive:$("ruleAlive").value,rule:$("ruleRule").value,stage:$("ruleStage").value,
    special:$("ruleSpecial").value,time:$("ruleTime").value,note:$("ruleNote").value.trim(),
    enabled:$("ruleEnabled").checked});
  store.set("rules",l);$("ruleCond").value=$("ruleAction").value=$("ruleNote").value="";$("ruleModal").hidden=true;renderKnowledge();
});
$("addNoteBtn").addEventListener("click",()=>{
  if(!$("noteText").value.trim())return;
  const l=store.get("notes",[]);l.push({stage:$("noteStage").value,rule:$("noteRule").value,
    category:$("noteCategory").value,text:$("noteText").value.trim()});
  store.set("notes",l);$("noteText").value="";$("noteModal").hidden=true;renderKnowledge();
});
function renderMaster(){
  $("masterInfo").textContent=`ブキ ${D.weapons.length}件（役割タグ初期値つき）／ステージ ${D.stages.length}件／スペシャル ${D.specials.length}件`;
  const q=$("masterSearch").value.trim();
  const w=D.weapons.filter(x=>!q||x.join(" ").includes(q)).slice(0,80)
    .map(x=>`<div class="item"><span><b>${esc(x[0])}</b>
      <span class="muted">${esc(x[2]||"")} / 無印: ${esc(x[3]||"")} / サブ: ${esc(x[4]||"")} / スペシャル: ${esc(x[5]||"")}</span></span>
      <span class="conf">${esc(roleOf(x[0]))}</span></div>`);
  const s=(D.stageDetails||[]).filter(x=>!q||x.name.includes(q)).map(x=>`<div class="item"><span><b>${esc(x.name)}</b>
    <span class="muted">${esc(x.origin||"")} / ${esc(x.added||"")} / 対応ルール: ${esc((x.rules||[]).join("・")||"限定")}</span><br>${esc(x.structure_note||"")}</span><span class="muted">ステージ</span></div>`);
  $("masterList").innerHTML=[...w,...s].join("")||'<p class="muted">見つかりませんでした。</p>';
}
$("masterSearch").addEventListener("input",renderMaster);

// ---- special criteria ----
function renderSpecialCriteria(){
  const q=$("specialSearch").value.trim();
  const crit=store.get("specialCriteria",{});
  const rows=D.specials.filter(s=>!q||s.includes(q));
  $("specialList").innerHTML=rows.map(name=>{
    const v=crit[name]||{};
    const btns=(field,opts)=>opts.map(o=>`<button data-crit="${esc(name)}|${field}|${o}" class="${v[field]===o?"active":""}">${o}</button>`).join("");
    return `<div class="roleRow"><span>${esc(name)}</span><span class="btns">抱え落ち ${btns("weight",["重い","普通","軽い"])} ／ 志向 ${btns("style",["早めに切る","味方と合わせる","温存する"])}</span></div>`;
  }).join("")||'<p class="muted">見つかりませんでした。</p>';
  $("specialList").querySelectorAll("[data-crit]").forEach(b=>b.addEventListener("click",()=>{
    const[name,field,val]=b.dataset.crit.split("|");
    const c=store.get("specialCriteria",{});c[name]=c[name]||{};
    c[name][field]=c[name][field]===val?"":val;store.set("specialCriteria",c);renderSpecialCriteria();
  }));
}
$("specialSearch").addEventListener("input",renderSpecialCriteria);

// ---- calibration ----
function renderCalibration(){
  const count=ty=>events.filter(e=>e.type===ty).length;
  const rows=[
    ["自分のデス",count("デス"),$("deaths").value],
    ["味方デス（全体）",count("味方デス推定"),""],
    ["敵デス（全体）",count("敵デス推定"),""],
    ["スペシャル使用",count("スペシャル使用"),$("specials").value],
    ["キル",count("キル"),$("kills").value],
  ];
  const ps=personalStatsData();
  const psSum=(team,f)=>[1,2,3,4].reduce((sum,s)=>sum+(parseFloat(ps[team+s][f])||0),0);
  const psEntered=(team,f)=>[1,2,3,4].some(s=>ps[team+s][f]!=="");
  if(psEntered("ally","deaths"))rows[1][2]=String(psSum("ally","deaths"));
  if(psEntered("enemy","deaths"))rows[2][2]=String(psSum("enemy","deaths"));
  const mapOpens=count("マップ開始");
  const unknown=samples.filter(s=>s.ally===0&&s.enemy===0).length;
  $("calibrationBody").innerHTML=`
    ${rows.map(([label,det,actual])=>{
      const diff=actual===""?null:det-parseFloat(actual);
      const warn=diff!==null&&diff!==0;
      return `<div class="item"><span><b>${label}</b></span><span>推定 ${det} ／ リザルト確定値 ${actual===""?"未入力":esc(actual)}${diff!==null?` ／ 差 ${diff>0?"+":""}${diff}`:""}${warn?' <span class="conf">要確認: タイムラインで誤検出・見逃しを修正してください</span>':""}</span></div>`;
    }).join("")}
    <div class="item"><span><b>マップを開いた回数（手入力イベント）</b></span><span>${mapOpens}回</span></div>
    <div class="item"><span><b>不明区間サンプル</b></span><span>${unknown}件 / ${samples.length}件</span></div>
    <p class="muted">個人別成績を入力すると、味方・敵デスの合計が校正に使われます。推定と確定値は分けて扱います。</p>`;
}

// ---- feedback ----
const FB_FEATURES=["デス推定（味方・敵）","スペシャル使用候補","戦況推定","タイムライン表示","サマリーの分かりやすさ","操作全般"];
const FB_VERDICTS=["未回答","正しい","だいたい正しい","誤検出が多い","見逃しが多い","判断できない"];
let fbMisses=store.get("fbMisses",[]);
(function initFeedback(){
  $("fbFeatures").innerHTML=FB_FEATURES.map((f,i)=>`
    <label>${esc(f)} <select id="fbFeature${i}">${FB_VERDICTS.map(v=>`<option>${v}</option>`).join("")}</select></label>`).join("");
  for(const ty of EVENT_TYPES)$("fbMissType").insertAdjacentHTML("beforeend",`<option>${esc(ty)}</option>`);
  const saved=store.get("feedbackDraft",{});
  FB_FEATURES.forEach((f,i)=>{if(saved.features&&saved.features[f])$("fbFeature"+i).value=saved.features[f]});
  for(const[id,key]of[["fbActualDeaths","actualDeaths"],["fbActualAllyDeaths","actualAllyDeaths"],
    ["fbActualEnemyDeaths","actualEnemyDeaths"],["fbActualSpecials","actualSpecials"],
    ["fbConfusing","confusing"],["fbFree","free"],["fbVideoCond","videoCond"]])
    if(saved[key]!==undefined)$(id).value=saved[key];
})();
function feedbackData(){
  const count=ty=>events.filter(e=>e.type===ty).length;
  const features={};FB_FEATURES.forEach((f,i)=>features[f]=$("fbFeature"+i).value);
  return{
    app:"Splat Log static feedback",version:5,createdAt:new Date().toISOString(),
    match:{result:$("result").value,rule:$("rule").value,stage:$("stage").value,
      weapon:$("weapon").value.trim(),mode:$("mode").value},
    detected:{selfDeaths:count("デス"),allyDeaths:count("味方デス推定"),
      enemyDeaths:count("敵デス推定"),specialUses:count("スペシャル使用")+count("スペシャル使用候補"),events:events.length},
    actual:{selfDeaths:$("fbActualDeaths").value,allyDeaths:$("fbActualAllyDeaths").value,
      enemyDeaths:$("fbActualEnemyDeaths").value,specialUses:$("fbActualSpecials").value},
    features,
    eventVerdicts:events.filter(e=>e.verdict).map(e=>({t:e.t,type:e.type,verdict:e.verdict,conf:e.conf||""})),
    misses:fbMisses,
    confusing:$("fbConfusing").value.trim(),free:$("fbFree").value.trim(),
    videoCond:$("fbVideoCond").value.trim()
  };
}
function feedbackText(){
  const d=feedbackData();
  const lines=[
    "## Splat Log テスト利用フィードバック","",
    `- ルール: ${d.match.rule} / ステージ: ${d.match.stage} / ブキ: ${d.match.weapon||"未入力"} / 勝敗: ${d.match.result||"不明"}`,
    `- 入力モード: ${d.match.mode}`,
    `- 動画の条件: ${d.videoCond||"未入力"}`,"",
    "### 検出数 vs 実際の数値",
    `- 自分のデス: 検出 ${d.detected.selfDeaths} / 実際 ${d.actual.selfDeaths||"未入力"}`,
    `- 味方デス: 推定 ${d.detected.allyDeaths} / 実際 ${d.actual.allyDeaths||"未入力"}`,
    `- 敵デス: 推定 ${d.detected.enemyDeaths} / 実際 ${d.actual.enemyDeaths||"未入力"}`,
    `- スペシャル使用: 候補 ${d.detected.specialUses} / 実際 ${d.actual.specialUses||"未入力"}`,"",
    "### 機能ごとの判定",
    ...Object.entries(d.features).map(([k,v])=>`- ${k}: ${v}`),"",
    "### イベント判定（タイムライン）",
    ...(d.eventVerdicts.length?d.eventVerdicts.map(e=>`- ${fmt(e.t)} ${e.type}: ${e.verdict}`):["- なし"]),"",
    "### 見逃し",
    ...(d.misses.length?d.misses.map(m=>`- ${fmt(m.t)} ${m.type}`):["- なし"]),"",
    "### 操作・表示で迷った点",d.confusing||"なし","",
    "### その他",d.free||"なし","",
    "```json",JSON.stringify(d,null,2),"```"
  ];
  return lines.join("\n");
}
function renderFeedback(){
  const d=feedbackData();
  $("fbCompare").textContent=`検出数: 自分デス ${d.detected.selfDeaths} / 味方デス推定 ${d.detected.allyDeaths} / 敵デス推定 ${d.detected.enemyDeaths} / スペシャル候補 ${d.detected.specialUses}（イベント合計 ${d.detected.events}件、判定済み ${d.eventVerdicts.length}件）`;
  $("fbMissList").innerHTML=fbMisses.map((m,i)=>`<div class="item"><span>${fmt(m.t)} <b>${esc(m.type)}</b>（見逃し）</span><button data-del-miss="${i}">削除</button></div>`).join("");
  $("fbMissList").querySelectorAll("[data-del-miss]").forEach(b=>b.addEventListener("click",()=>{
    fbMisses.splice(+b.dataset.delMiss,1);store.set("fbMisses",fbMisses);renderFeedback()}));
  $("fbPreview").textContent=feedbackText();
  const answered=Object.values(d.features).filter(v=>v!=="未回答").length;
  $("fbFeatureStatus").textContent=answered?`${answered}/${FB_FEATURES.length} 項目入力済み`:"未入力";
  const actualFilled=Object.values(d.actual).filter(v=>v!=="").length;
  $("fbActualStatus").textContent=actualFilled?`${actualFilled}/4 項目入力済み`:"未入力";
  $("fbMissStatus").textContent=`${fbMisses.length}件`;
  $("fbFreeStatus").textContent=(d.confusing||d.free||d.videoCond)?"入力済み":"未入力";
  store.set("feedbackDraft",{features:d.features,actualDeaths:d.actual.selfDeaths,
    actualAllyDeaths:d.actual.allyDeaths,actualEnemyDeaths:d.actual.enemyDeaths,
    actualSpecials:d.actual.specialUses,confusing:d.confusing,free:d.free,videoCond:d.videoCond});
}
$("fbAddMiss").addEventListener("click",()=>{
  fbMisses.push({t:parseFloat($("fbMissTime").value)||0,type:$("fbMissType").value});
  fbMisses.sort((a,b)=>a.t-b.t);store.set("fbMisses",fbMisses);$("fbMissModal").hidden=true;renderFeedback();
});
for(const id of["fbActualDeaths","fbActualAllyDeaths","fbActualEnemyDeaths","fbActualSpecials","fbConfusing","fbFree","fbVideoCond"])
  $(id).addEventListener("input",renderFeedback);
FB_FEATURES.forEach((f,i)=>$("fbFeature"+i).addEventListener("change",renderFeedback));
$("fbIssueBtn").addEventListener("click",()=>{
  const body=feedbackText();
  const title=encodeURIComponent("[feedback] テスト利用フィードバック");
  const url=`https://github.com/NullUser52/SplatLog/issues/new?title=${title}&body=${encodeURIComponent(body)}`;
  if(url.length>7500){
    $("fbStatus").textContent="内容が長くIssueリンクに収まりません。「JSONで書き出す」か「内容をコピー」で送ってください。";
    return;
  }
  window.open(url,"_blank","noopener");
  $("fbStatus").textContent="GitHub Issueの作成画面を開きました。内容を確認して送信してください（GitHubアカウントが必要です）。";
});
$("fbCopyBtn").addEventListener("click",async()=>{
  try{await navigator.clipboard.writeText(feedbackText());$("fbStatus").textContent="フィードバック内容をコピーしました。Discordなどに貼って送れます。"}
  catch(e){prompt("コピーしてください",feedbackText())}
});
$("fbJsonBtn").addEventListener("click",()=>{
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([JSON.stringify(feedbackData(),null,2)],{type:"application/json"}));
  a.download="splatlog-feedback.json";a.click();URL.revokeObjectURL(a.href);
});

function renderMatchSummary(){
  const parts=[$("rule").value,$("stage").value,$("weapon").value.trim(),$("result").value].filter(Boolean);
  $("matchInfoSummary").textContent=parts.length?parts.join(" / "):"未入力（任意です）";
}
function renderAll(){renderSummary();renderEvents();renderMatches();renderLabels();renderRoles();renderSpecialCriteria();renderKnowledge();renderMaster();renderCalibration();renderFeedback();renderMatchSummary()}
renderAll();
