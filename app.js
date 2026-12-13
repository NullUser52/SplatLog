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
const EVENT_TYPES=["キル","デス","復帰","スペシャル使用","SP満タン","味方デス推定","敵デス推定","マップ開始","マップ終了","メモ"];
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
function roleOf(name){const over=store.get("roles",{});if(over[name])return over[name];const w=D.weapons.find(w=>w[0]===name);return w?w[1]:""}
$("weapon").addEventListener("input",()=>{const r=roleOf($("weapon").value.trim());$("weaponInfo").textContent=r?`役割タグ: ${r}（初期値は作成者入力、入力タブで変更可）`:""});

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
const ALLY_X=[372,437,502,567],ENEMY_X=[712,777,842,907];
function seek(t){return new Promise((res,rej)=>{const to=setTimeout(()=>res(),3000);
  video.addEventListener("seeked",function h(){clearTimeout(to);video.removeEventListener("seeked",h);res()});
  video.currentTime=t;})}
function regionScore(ctx,W,H,x,y,w,h,mode){
  const sx=W/1280,sy=H/720;
  const img=ctx.getImageData(Math.max(0,x*sx),Math.max(0,y*sy),Math.max(1,w*sx),Math.max(1,h*sy)).data;
  let hit=0,n=0;
  for(let i=0;i<img.length;i+=16){const r=img[i],g=img[i+1],b=img[i+2];n++;
    if(mode==="yellow"){if(r>170&&g>140&&b<130)hit++}
    else{const mx=Math.max(r,g,b),mn=Math.min(r,g,b);if(mx>90&&(mx-mn)>55)hit++}}
  return n?hit/n:0;
}
$("analyzeBtn").addEventListener("click",async()=>{
  if(!video.src){$("status").textContent="先に動画を読み込んでください。サンプルでも操作を確認できます。";return}
  if(!isFinite(video.duration)||video.duration<=0){$("status").textContent="動画の長さを取得できませんでした。再生できるか確認してください。";return}
  const step=parseFloat($("interval").value),dur=video.duration;
  const canvas=document.createElement("canvas");canvas.width=640;canvas.height=360;
  const ctx=canvas.getContext("2d",{willReadFrequently:true});
  const raw=[];$("progress").hidden=false;$("analyzeBtn").disabled=true;
  try{
    for(let t=0;t<=dur;t+=step){
      await seek(Math.min(t,dur-0.05));
      ctx.drawImage(video,0,0,640,360);
      raw.push({t,
        ally:ALLY_X.map(x=>regionScore(ctx,640,360,x-24,20,48,42,"color")),
        enemy:ENEMY_X.map(x=>regionScore(ctx,640,360,x-24,20,48,42,"color")),
        special:regionScore(ctx,640,360,1160,0,120,110,"yellow")});
      $("progress").value=t/dur;$("status").textContent=`解析中… ${fmt(t)} / ${fmt(dur)}`;
    }
  }finally{$("progress").hidden=true;$("analyzeBtn").disabled=false}
  // baseline per slot = 90th percentile; alive if score keeps >45% of baseline
  const base=arr=>{const s=[...arr].sort((a,b)=>a-b);return s[Math.floor(s.length*0.9)]||0};
  const ab=ALLY_X.map((_,i)=>base(raw.map(r=>r.ally[i]))),eb=ENEMY_X.map((_,i)=>base(raw.map(r=>r.enemy[i])));
  const alive=(v,b)=>b>0.03&&v>0.45*b;
  samples=raw.map(r=>({t:r.t,
    ally:r.ally.filter((v,i)=>alive(v,ab[i])).length,
    enemy:r.enemy.filter((v,i)=>alive(v,eb[i])).length,
    allySlots:r.ally.map((v,i)=>alive(v,ab[i])),enemySlots:r.enemy.map((v,i)=>alive(v,eb[i])),
    special:r.special}));
  events=[];
  const slotEvents=(key,type)=>{
    for(let i=1;i<samples.length;i++)for(let s=0;s<4;s++){
      const prev=samples[i-1][key][s],now=samples[i][key][s];
      const next=samples[i+1]?samples[i+1][key][s]:now;
      if(prev&&!now&&!next)events.push({t:samples[i].t,type,slot:s+1,conf:"低〜中",basis:`上部アイコン スロット${s+1} の色低下（推定）`});
      if(!prev&&now&&next&&type==="味方デス推定")events.push({t:samples[i].t,type:"復帰",slot:s+1,conf:"低〜中",basis:`味方スロット${s+1} の色回復（推定）`});
    }};
  slotEvents("allySlots","味方デス推定");slotEvents("enemySlots","敵デス推定");
  // special: full = yellow ratio high; use = sharp drop after accumulation (guard against start flash)
  let fullSince=null;
  for(let i=1;i<samples.length;i++){
    const p=samples[i-1].special,c=samples[i].special;
    if(c>0.15&&fullSince===null){fullSince=samples[i].t;events.push({t:samples[i].t,type:"SP満タン",conf:"中",basis:`ゲージ黄色率 ${c.toFixed(2)}`})}
    if(fullSince!==null&&p>0.15&&c<0.05){events.push({t:samples[i].t,type:"スペシャル使用",conf:"中",basis:`黄色率 ${p.toFixed(2)}→${c.toFixed(2)} の急落`});fullSince=null}
    if(c<0.05&&fullSince!==null&&samples[i].t-fullSince>20)fullSince=null;
  }
  events.sort((a,b)=>a.t-b.t);
  $("status").textContent=`解析完了: 候補 ${events.length} 件（推定）。サマリーとタイムラインで確認・修正できます。`;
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
      <div class="stat"><b>${count("スペシャル使用")}</b>スペシャル使用候補</div>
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
    ${chart}
    <h3>改善ポイント候補</h3><ul>${tips.map(t=>`<li>${esc(t)}</li>`).join("")}</ul>
    <p class="muted">推定と確定は分けて表示しています。リザルトの確定値は静的版では手入力のみです。</p>`;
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
  countLead:$("countLead").value,kills:$("kills").value,deaths:$("deaths").value,assists:$("assists").value,specials:$("specials").value,paint:$("paint").value,countAlly:$("countAlly").value,countEnemy:$("countEnemy").value,memo:$("memo").value,mode:$("mode").value,events,samples}}
$("saveBtn").addEventListener("click",()=>{
  const list=store.get("matches",[]);const m=matchData();currentId=m.id;
  const i=list.findIndex(x=>x.id===m.id);if(i>=0)list[i]=m;else list.unshift(m);
  store.set("matches",list);$("status").textContent="このブラウザに保存しました。";renderMatches();
});
function renderMatches(){
  const list=store.get("matches",[]);
  $("matchCount").textContent=list.length?`(${list.length})`:"";
  const wins=list.filter(m=>m.result==="勝ち").length,losses=list.filter(m=>m.result==="負け").length;
  const avgDeaths=list.length?(list.reduce((a,m)=>a+(m.events||[]).filter(e=>e.type==="味方デス推定").length,0)/list.length).toFixed(1):"—";
  $("trend").innerHTML=list.length?`<div class="stats">
    <div class="stat"><b>${list.length}</b>保存試合数</div>
    <div class="stat"><b>${wins}勝 ${losses}敗</b>勝敗（入力分のみ）</div>
    <div class="stat"><b>${avgDeaths}</b>味方デス推定の平均</div></div>`
    :'<p class="muted">保存済み試合はまだありません。</p>';
  $("matchList").innerHTML=list.map(m=>`<div class="item"><span><b>${esc(m.rule||"")}</b> ${esc(m.stage||"")} ${esc(m.weapon||"")} ${esc(m.result||"")}
    <span class="muted">${esc((m.savedAt||"").slice(0,10))} / イベント${(m.events||[]).length}件</span></span>
    <span><button data-open="${m.id}">開く</button> <button data-del-match="${m.id}">削除</button></span></div>`).join("");
  $("matchList").querySelectorAll("[data-open]").forEach(b=>b.addEventListener("click",()=>{
    const m=list.find(x=>x.id==b.dataset.open);if(!m)return;currentId=m.id;
    $("result").value=m.result||"";$("rule").value=m.rule||D.rules[0];$("stage").value=m.stage||D.stages[0];
    $("weapon").value=m.weapon||"";$("countLead").value=m.countLead||"";$("memo").value=m.memo||"";
      for(const id of["kills","deaths","assists","specials","paint","countAlly","countEnemy"])$(id).value=m[id]||"";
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
    rules:store.get("rules",[]),notes:store.get("notes",[])};
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
  a.download="splatlog-export.json";a.click();URL.revokeObjectURL(a.href);
});
$("importFile").addEventListener("change",async e=>{
  const f=e.target.files[0];if(!f)return;
  try{const d=JSON.parse(await f.text());
    for(const k of["matches","labels","roles","rules","notes"])if(d[k]!==undefined)store.set(k,d[k]);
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
  $("roleList").innerHTML=rows.map(w=>`<div class="roleRow"><span>${esc(w[0])}</span><span class="btns">${
    ROLES.map(r=>`<button data-role="${esc(w[0])}|${r}" class="${roleOf(w[0])===r?"active":""}">${r}</button>`).join("")}</span></div>`).join("")
    +(D.weapons.filter(w=>!q||w[0].includes(q)).length>80?'<p class="muted">検索で絞り込んでください（80件まで表示）。</p>':"");
  $("roleList").querySelectorAll("[data-role]").forEach(b=>b.addEventListener("click",()=>{
    const[name,role]=b.dataset.role.split("|");const over=store.get("roles",{});over[name]=role;store.set("roles",over);renderRoles()}));
}
$("roleSearch").addEventListener("input",renderRoles);
function renderKnowledge(){
  const rules=store.get("rules",[]),notes=store.get("notes",[]);
  $("ruleList").innerHTML=rules.map((r,i)=>`<div class="item"><span><b>${esc(r.cond)}</b> → ${esc(r.action)}</span><button data-del-rule="${i}">削除</button></div>`).join("")||'<p class="muted">ルールはまだありません。</p>';
  $("noteList").innerHTML=notes.map((n,i)=>`<div class="item"><span><b>${esc(n.stage)}</b> ${esc(n.text)}</span><button data-del-note="${i}">削除</button></div>`).join("")||'<p class="muted">注意点はまだありません。</p>';
  $("ruleList").querySelectorAll("[data-del-rule]").forEach(b=>b.addEventListener("click",()=>{const l=store.get("rules",[]);l.splice(+b.dataset.delRule,1);store.set("rules",l);renderKnowledge()}));
  $("noteList").querySelectorAll("[data-del-note]").forEach(b=>b.addEventListener("click",()=>{const l=store.get("notes",[]);l.splice(+b.dataset.delNote,1);store.set("notes",l);renderKnowledge()}));
}
$("addRuleBtn").addEventListener("click",()=>{
  if(!$("ruleCond").value.trim()||!$("ruleAction").value.trim())return;
  const l=store.get("rules",[]);l.push({cond:$("ruleCond").value.trim(),action:$("ruleAction").value.trim()});
  store.set("rules",l);$("ruleCond").value=$("ruleAction").value="";$("ruleModal").hidden=true;renderKnowledge();
});
$("addNoteBtn").addEventListener("click",()=>{
  if(!$("noteText").value.trim())return;
  const l=store.get("notes",[]);l.push({stage:$("noteStage").value,text:$("noteText").value.trim()});
  store.set("notes",l);$("noteText").value="";$("noteModal").hidden=true;renderKnowledge();
});
function renderMaster(){
  $("masterInfo").textContent=`ブキ ${D.weapons.length}件（役割タグ初期値つき）／ステージ ${D.stages.length}件／スペシャル ${D.specials.length}件`;
  const q=$("masterSearch").value.trim();
  const w=D.weapons.filter(x=>!q||x[0].includes(q)).slice(0,40)
    .map(x=>`<div class="item"><span>${esc(x[0])}</span><span class="conf">${esc(roleOf(x[0]))}</span></div>`);
  const s=D.stages.filter(x=>!q||x.includes(q)).map(x=>`<div class="item"><span>${esc(x)}</span><span class="muted">ステージ</span></div>`);
  $("masterList").innerHTML=[...w,...s].join("")||'<p class="muted">見つかりませんでした。</p>';
}
$("masterSearch").addEventListener("input",renderMaster);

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
      enemyDeaths:count("敵デス推定"),specialUses:count("スペシャル使用"),events:events.length},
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
function renderAll(){renderSummary();renderEvents();renderMatches();renderLabels();renderRoles();renderKnowledge();renderMaster();renderFeedback();renderMatchSummary()}
renderAll();
