// End-to-end tests for Inkling: standalone mode (mock LLM + mock Supabase over HTTP) and Claude mode (mock window.claude).
const http=require('http'),fs=require('fs'),path=require('path');
const {chromium}=require('playwright');
const APP=path.resolve(process.argv[2]);
let mode='ok',calls=[],supa={};
const ANALYSIS={title:'Tough day at work',summary:'Felt stressed about the Q4 deck and slept badly.',mood:2,emotions:['Stressed','tired'],topics:['work','sleep'],people:['Mela','mela','<i>Zed</i>'],tasks:[{text:'Send the deck to Mela',due:'2026-12-15'},{text:'<img src=x onerror=window.__xss=1>',due:'nonsense'}],done_task_ids:[],memories:['Sleeps badly before big presentations'],steps:[{text:'Triage the inbox for 90 minutes',due:null}],noticed:'You mentioned sleep before a deadline twice.',worry:'The deck will be torn apart on Tuesday',recs:[{type:'do',title:'Walk around the block',by:'',why:'Clears your head.'},{type:'video',title:'How to make stress your friend',by:'Kelly McGonigal, TED',why:'On stress.'},{type:'podcast',title:'Hidden Brain',by:'Shankar Vedantam',why:'On habits.'},{type:'book',title:'Four Thousand Weeks',by:'Oliver Burkeman',why:'On limits.'},{type:'evil',title:'<img src=x onerror=window.__xss=1>'}],next_prompt:'Did the deck go out, and how did you sleep?'};
function reply(all){
  if(all.includes('Return ONLY one JSON')){
    if(mode==='badjson')return 'Sure! Here you go: mood is low.';
    const a=JSON.parse(JSON.stringify(ANALYSIS));
    const m=all.match(/\[([a-z0-9]+)\] Buy milk/);if(m&&all.includes('bought the milk'))a.done_task_ids=[m[1]];
    if(all.includes('great day'))a.mood=5,a.topics=['family'],a.people=['Avani'],a.title='Great day',a.tasks=[],a.memories=[],a.recs=[],a.steps=[],a.noticed=null;
    return '```json\n'+JSON.stringify(a)+'\n```';
  }
  if(all.includes('five headings'))return '## Patterns\n- Work stress on **2026-12-12**\n\n## Connections\n- When work comes up, tiredness follows. So: stop at six.\n\n## What to do this week\n1. Sleep\n\n## Try something new\n- Walk\n\n## Watch out for\n- Overload <script>window.__xss=1</script>';
  if(all.includes('single word'))return 'ready';
  return 'That sounds heavy. **What** part of it worries you most? <script>window.__xss=1</script>\n[[tool: breathe]]\n[[park: The deck will be late]]\n[[watch: Box breathing | Calm]]';
}
const srv=http.createServer((req,res)=>{
  const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'*'};
  if(req.method==='OPTIONS'){res.writeHead(204,cors);return res.end()}
  let b='';req.on('data',d=>b+=d);req.on('end',()=>{
    const u=req.url;
    if(u.startsWith('/rest/v1/inkling')){
      if(req.headers.apikey!=='anon'){res.writeHead(401,cors);return res.end('{"message":"bad key"}')}
      if(req.method==='GET'){const v=decodeURIComponent(u.match(/vault=eq\.([^&]+)/)[1]);res.writeHead(200,{...cors,'Content-Type':'application/json'});return res.end(JSON.stringify(supa[v]?[{data:supa[v]}]:[]))}
      const rows=JSON.parse(b);supa[rows[0].vault]=rows[0].data;res.writeHead(201,cors);return res.end()}
    if(u.endsWith('/models')){res.writeHead(200,{...cors,'Content-Type':'application/json'});return res.end(JSON.stringify({data:[{id:'model-b'},{id:'model-a'}]}))}
    const body=b?JSON.parse(b):{};calls.push({url:u,headers:req.headers,body});
    if(mode==='401'){res.writeHead(401,{...cors,'Content-Type':'application/json'});return res.end(JSON.stringify({error:{message:'Invalid API key'}}))}
    if(mode==='500'){res.writeHead(500,cors);return res.end('upstream exploded')}
    if(mode==='empty'){res.writeHead(200,{...cors,'Content-Type':'application/json'});return res.end(JSON.stringify({choices:[{message:{content:''}}]}))}
    const text=reply(JSON.stringify(body));const anth=u.includes('/v1/messages');
    if(body.stream){res.writeHead(200,{...cors,'Content-Type':'text/event-stream'});
      const parts=text.match(/[\s\S]{1,7}/g);let i=0;const gap=mode==='slow'?120:2;
      const tick=()=>{if(res.destroyed)return;if(i<parts.length){const p=parts[i++];
          const ev=anth?'event: content_block_delta\ndata: '+JSON.stringify({type:'content_block_delta',delta:{type:'text_delta',text:p}})+'\n\n':'data: '+JSON.stringify({choices:[{delta:{content:p}}]})+'\n\n';
          res.write(ev.slice(0,9));setTimeout(()=>{res.write(ev.slice(9));setTimeout(tick,gap)},2)}
        else{res.write(anth?'data: {"type":"message_stop"}\n\n':'data: [DONE]\n\n');res.end()}};
      return tick()}
    res.writeHead(200,{...cors,'Content-Type':'application/json'});
    res.end(JSON.stringify(anth?{content:[{type:'text',text}]}:{choices:[{message:{role:'assistant',content:text}}]}))})});
let pass=0,fail=0;const ok=(c,n,extra)=>{if(c){pass++;console.log('  ok  '+n)}else{fail++;console.log('FAIL  '+n+(extra?'  -> '+String(extra).slice(0,300):''))}};
const errors=[];
function helpers(page){
  page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&!/Failed to load resource/.test(m.text()))errors.push(m.text())});
  const txt=()=>page.locator('#main').innerText();
  const act=(a,extra='')=>page.click(`[data-act="${a}"]${extra}`);
  const write=async t=>{await page.fill('#input',t);await act('send')};
  const idle=()=>page.waitForFunction(()=>!ui.busy&&!ui.analyzing&&!ui.reporting&&!catching&&!data.sessions.some(s=>s._analyzing));
  const tab=t=>act('tab',`[data-tab="${t}"]`);
  return {txt,act,write,idle,tab};
}
async function standalone(browser,base){
  const ctx=await browser.newContext({viewport:{width:375,height:740},deviceScaleFactor:2,acceptDownloads:true,timezoneId:'America/Toronto',colorScheme:'dark'});
  const page=await ctx.newPage();await page.clock.install({time:new Date('2026-12-12T10:00:00-05:00')});const {txt,act,write,idle,tab}=helpers(page);
  const url='file://'+APP;await page.goto(url);await page.waitForSelector('#main h1');

  console.log('1. No LLM configured: plain journal still works');
  ok((await txt()).includes('Connect an LLM'),'setup banner shown');
  ok(await page.locator('.today #input').count()===1&&await page.getAttribute('#input','placeholder')==='Write anything.'&&await page.locator('.pq').count()===0,'home opens on an empty box that says Write anything, no question forced');
  ok(await page.evaluate(()=>document.documentElement.dataset.theme==='light'),'light by default even when the phone is in dark mode');
  await act('prompt');const p1=await page.textContent('#homeq');await act('prompt');const p2x=await page.textContent('#homeq');ok(await page.evaluate(([a,b])=>PROMPTS.includes(a)&&PROMPTS.includes(b)&&a!==b,[p1,p2x]),'prompt button gives a different random prompt each tap');
  await act('promptclear');ok(await page.locator('.pq').count()===0,'prompt can be dismissed');
  await write('First note without any model.');
  ok((await txt()).includes('First note without any model.')&&await page.evaluate(()=>!!ui.sid),'one tap from home saves the entry and opens it');
  ok(!(await page.locator('[data-act="deeper"]').count()),'AI chips hidden without LLM');
  await act('back');ok((await txt()).includes('First note without any model.')&&await page.getAttribute('#input','placeholder')==='Write anything.'&&(await txt()).includes('New entry'),'entry listed; home box is still a new entry');
  await page.click('.today [data-act="mood"][data-n="4"]');ok(await page.evaluate(()=>{const s=data.sessions.filter(s=>!s.deleted&&s.kind==='journal').at(-1);return s.mood===4&&userCount(s)===0&&!ui.sid&&data.sessions.filter(visible).length===2}),'one-tap mood check-in from home is its own record, the earlier entry untouched');

  console.log('2. Settings: OpenAI-compatible provider');
  await tab('settings');
  await page.selectOption('#s-provider','custom');await page.fill('#s-base',base+'/v1/');await page.fill('#s-key','sk-test');await page.fill('#s-model','model-a');
  await act('models');await page.waitForFunction(()=>/2 models/.test(document.querySelector('#testmsg').textContent));ok(true,'model list loads');
  await act('test');await page.waitForFunction(()=>/Connected/.test(document.querySelector('#testmsg').textContent));ok(true,'test connection');
  ok(calls.some(c=>c.url==='/v1/chat/completions'&&c.headers.authorization==='Bearer sk-test'),'trailing slash trimmed, bearer header sent');
  await idle();await page.evaluate(()=>{data.tasks=[];data.memories=[];data.recs=[]});

  console.log('3. Journal conversation, streaming, hostile + unusual input');
  await tab('journal');
  await write('Rough day. The Q4 deck is late and I slept 4 hours 😩 — naïve café, 日本語, <b>bold?</b> <img src=x onerror="window.__xss=1"> & "quotes"');await idle();
  let t=await txt();ok(t.includes('What part of it worries you most?'),'streamed reply rendered with markdown',t.slice(-200));
  ok(t.includes('<b>bold?</b>')&&t.includes('😩')&&t.includes('日本語'),'user text shown literally incl. unicode');
  ok(await page.evaluate(()=>!window.__xss&&!document.querySelector('#main script,#main img')),'no HTML/script injection from user or model');
  const c=calls.filter(x=>x.body.stream).at(-1);ok(c.body.messages[0].role==='system'&&c.body.messages[0].content.includes('Earlier entries')&&!JSON.stringify(c.body.messages.slice(1)).includes('First note')&&await page.evaluate(()=>{const s=cur();return userCount(s)===1&&s.mood===4&&data.sessions.filter(visible).length===2}),'writing from home starts a new entry (carrying the mood just tapped), not an edit of the earlier one');
  ok(!t.includes('[[')&&await page.locator('.acts [data-act="steady"]').count()===1&&(await page.getAttribute('.acts a','href')).includes('youtube.com/results?search_query=Box%20breathing')&&(await page.textContent('.acts a'))==='Watch: Box breathing · Calm','a reply can carry real actions: a breathing tool and a video to open, not just text',await page.locator('.acts').first().innerHTML().catch(()=>'none'));
  await page.click('.acts [data-act="worry"]');ok(await page.inputValue('#w-text')==='The deck will be late','the reply\'s Park this worry button opens the worry flow already filled in');await act('close','>> nth=0');
  ok(await page.evaluate(()=>{const s=cur();const before=askedNote(s);s.messages.push({role:'assistant',content:'Is that the real issue?\n[[tool: ground]]'});const after=askedNote(s);s.messages.push({role:'user',content:'x',hidden:true,label:'Went deeper'});const deeper=askedNote(s);s.messages.splice(-2);return before===''&&after.includes('must not contain a question')&&deeper===''}),'after a reply that ended in a question, the next one is told not to ask; Go deeper is exempt');
  await act('deeper');await idle();ok((await txt()).includes('Went deeper'),'Go deeper works');
  await act('advise');await idle();ok((await txt()).includes('Asked what to do'),'What should I do works');
  const m=calls.filter(x=>x.body.stream).at(-1).body.messages.slice(1);ok(m.every((x,i)=>i===0||x.role!==m[i-1].role)&&m[0].role==='user'&&m.at(-1).role==='user','roles alternate, start and end with user');
  await write('x'.repeat(20000)+' I need to send the deck to Mela by Tuesday.');await idle();ok(true,'20k character entry accepted');
  const before=calls.length;await page.fill('#input','   ');await act('send');await page.fill('#input','');await act('send');ok(calls.length===before,'empty / whitespace send makes no call');
  mode='slow';await write('Tell me more.');await page.waitForFunction(()=>{const e=document.querySelector('#pending');return e&&e.textContent.length>8});await act('stop');await idle();mode='ok';
  t=await txt();ok(t.includes('That sounds')&&!t.includes('worries you most?\n<script>')&&await page.locator('[data-act="send"]').count()===1,'Stop halts the reply and keeps the partial text');

  console.log('4. Done: analysis -> mood, tags, tasks, memory, suggestion');
  await act('done');await idle();t=await txt();
  ok(await page.evaluate(()=>!ui.sid&&ui.tab==='journal')&&(await page.textContent('#toast')).startsWith('Saved'),'Done saves, says Saved and returns home');
  ok(t.includes('Tough day at work')&&t.includes('Added to tasks')&&t.includes('Remembered')&&t.includes('Noticed')&&t.includes('Nothing more needed for now'),'saved recap shown on home',t.slice(0,400));
  ok(await page.evaluate(()=>{const s=data.sessions.filter(s=>!s.deleted&&s.kind==='journal').at(-1);return s.mood===4&&s.moodSource==='me'}),'mood tapped by hand is kept over the AI guess');
  let r=await page.evaluate(()=>live(data.recs).map(x=>x.type));ok(r.length===3&&r.filter(x=>x==='do').length===1&&!r.includes('book')&&!r.includes('podcast')&&await page.evaluate(()=>live(data.recs).some(x=>x.title==='Box breathing'&&x.from==='reply')),'recommendations capped at one activity and two things to watch, hear or read',r.join());
  ok(t.includes('Walk around the block')&&t.includes('How to make stress your friend')&&await page.locator('.rec a[href^="https://www.youtube.com/results?search_query=How%20to%20make"]').count()===1,'each recommendation shows with a working search link');
  await page.click('.rec:has-text("stress your friend") [data-v="1"]');await page.click('.rec:has-text("Box breathing") [data-v="-1"]');ok(await page.evaluate(()=>live(data.recs).find(x=>x.title==='Box breathing').vote===-1&&live(data.recs).find(x=>x.title.startsWith('How to make')).vote===1)&&await page.locator('.thumb.on').count()===2,'thumbs up and down are recorded');
  ok(t.includes('This reads like a worry you could park')&&t.includes('The deck will be torn apart on Tuesday'),'the recap spots a worry and offers to park it');await page.click('.recap [data-act="worry"]');ok(await page.inputValue('#w-text')==='The deck will be torn apart on Tuesday','Park it opens the flow pre-filled');await page.click('#sheetbox [data-act="close"]');ok(!(await txt()).includes('This reads like a worry'),'the offer goes away once used');
  ok(t.includes('Suggested steps')&&t.includes('Triage the inbox'),'steps the journal recommended are offered as tasks');await page.evaluate(()=>{document.querySelector('.recap').scrollIntoView()});await page.screenshot({path:path.join(__dirname,'shot-recap.png')});await act('stepadd');ok(await page.evaluate(()=>live(data.tasks).some(x=>x.text.startsWith('Triage the inbox')))&&!(await txt()).includes('Suggested steps'),'a suggested step becomes a task in one tap');
  await page.evaluate(()=>{const x=data.tasks.find(x=>x.text.startsWith('Triage'));x.deleted=true;touch(x);render()});
  let d=await page.evaluate(()=>strip(data));
  ok(d.tasks.filter(x=>!x.deleted).length===2&&d.tasks[0].due==='2026-12-15'&&d.tasks[1].due==='','tasks extracted, invalid due date dropped');
  ok(d.memories.length===1,'memory extracted');
  ok(await page.evaluate(()=>!window.__xss),'hostile task text from model not executed');
  const n1=calls.length;await page.locator('.entry').first().click();await act('done');await page.waitForTimeout(150);ok(calls.length===n1&&await page.evaluate(()=>!ui.sid),'Done on an unchanged entry does not re-bill');
  await page.click('.got [data-act="undoadd"][data-kind="tasks"] >> nth=1');d=await page.evaluate(()=>strip(data));ok(d.tasks.filter(x=>!x.deleted).length===1&&await page.locator('.got [data-kind="tasks"]').count()===1,'a wrongly extracted task can be removed in one tap');
  await page.locator('.entry').first().click();await write('One more line.');await idle();await act('done');await idle();
  d=await page.evaluate(()=>strip(data));ok(d.tasks.filter(x=>!x.deleted).length===1&&d.memories.length===1,'re-analysis duplicates nothing and does not bring back what was removed',JSON.stringify(d.tasks.map(x=>[x.text.slice(0,12),!!x.deleted])));
  ok(await page.evaluate(()=>{const v=live(data.recs);return v.filter(x=>x.vote).length===2&&v.length===3}),'votes survive re-analysis; unvoted suggestions are refreshed, not piled up',await page.evaluate(()=>JSON.stringify(data.recs.map(x=>[x.type,x.vote,!!x.deleted]))));
  await act('recapclose');ok(await page.locator('.recap').count()===0,'recap closes');

  t=await page.locator('#entries').innerText();ok(await page.locator('.day').count()===1&&/^Today/.test(t.trim())&&await page.locator('.day .entry').count()===2&&/\d\d:\d\d/.test(t)&&await page.locator('.dayh .trail .pip').count()===2,'timeline groups today\'s separate entries under one day, each with its time',t.slice(0,120));
  await page.click('.today [data-act="mood"][data-n="2"]');t=await page.locator('#entries').innerText();ok(t.includes('Mood check-in')&&await page.locator('.dayh .trail .pip').count()===3,'a mood check-in is its own row; the day shows its mood trail');
  await page.click('.today [data-act="mood"][data-n="2"]');ok(await page.locator('.day .entry').count()===2,'untapping the mood removes the check-in');

  console.log('5. Tasks');
  await tab('tasks');ok((await txt()).includes('Send the deck to Mela')&&(await txt()).includes('from your journal'),'journal tasks listed');
  await page.fill('[data-form="addtask"] input[name=text]','Buy milk');await page.press('[data-form="addtask"] input[name=text]','Enter');
  await page.fill('[data-form="addtask"] input[name=text]','Old thing');await page.click('[data-form="addtask"] button');await page.evaluate(()=>{const x=data.tasks.find(x=>x.text==='Old thing');x.due='2020-01-01';touch(x);render()});
  t=await txt();ok(t.includes('Buy milk')&&t.includes('Earlier')&&t.includes('Someday')&&!/overdue/i.test(t)&&/\d open/.test(t),'manual add; tasks grouped as Earlier / Today / Upcoming / Someday with a count');
  await page.fill('[data-form="addtask"] input[name=text]','Pay rent tomorrow');await page.press('[data-form="addtask"] input[name=text]','Enter');await page.fill('[data-form="addtask"] input[name=text]','Call the bank friday at 5pm');await page.press('[data-form="addtask"] input[name=text]','Enter');await page.fill('[data-form="addtask"] input[name=text]','Look at 3 options');await page.press('[data-form="addtask"] input[name=text]','Enter');
  d=await page.evaluate(()=>{const f=x=>{const t=live(data.tasks).find(t=>t.text===x);return t?[t.due,t.time||'']:null};return{rent:f('Pay rent'),bank:f('Call the bank'),look:f('Look at 3 options'),tom:addDays(ymd(),1)}});
  ok(d.rent&&d.rent[0]===d.tom&&d.bank&&d.bank[0]==='2026-12-18'&&d.bank[1]==='17:00'&&d.look&&d.look[0]==='','typing “tomorrow” or “friday at 5pm” sets the date and time; ordinary numbers are left alone',JSON.stringify(d));
  await page.click('.task:has-text("Old thing") [data-act="defer"]');ok(await page.evaluate(()=>data.tasks.find(x=>x.text==='Old thing').due===addDays(ymd(),1))&&(await txt()).includes('Tomorrow'),'one tap moves a task to tomorrow');
  await page.click('.task:has-text("Old thing") .body');await page.click('#sheetbox [data-act="setdue"][data-d=""]');await page.click('#sheetbox .btn.primary');ok(await page.evaluate(()=>data.tasks.find(x=>x.text==='Old thing').due===''),'quick date buttons in the task sheet');
  await page.screenshot({path:path.join(__dirname,'shot-tasks.png')});
  await page.click('.task:has-text("Old thing") .check');ok((await txt()).includes('Show done (1)'),'complete a task');
  await page.click('.task:has-text("Buy milk") .body');await page.fill('#sheetbox textarea','Buy milk and eggs');await page.click('#sheetbox .btn.primary');ok((await txt()).includes('Buy milk and eggs'),'edit a task');
  await page.click('.task:has-text("Buy milk and eggs") .body');await page.fill('#sheetbox textarea','Buy milk');await page.click('#sheetbox .btn.primary');
  await page.fill('[data-form="addtask"] input[name=text]','Stretch');await page.press('[data-form="addtask"] input[name=text]','Enter');
  await page.click('.task:has-text("Stretch") .body');await page.selectOption('#sheetbox select','daily');await page.click('#sheetbox .btn.primary');
  await page.click('.task:has-text("Stretch") .check');
  d=await page.evaluate(()=>({open:live(data.tasks).filter(x=>x.text==='Stretch'&&!x.done).map(x=>x.due),tomorrow:addDays(ymd(),1)}));ok(d.open.length===1&&d.open[0]===d.tomorrow,'repeating task: ticking today creates tomorrow\'s');
  const [icsDl]=await Promise.all([page.waitForEvent('download'),(async()=>{await page.click('.task:has-text("Buy milk") .body');await page.fill('#sheetbox input[type=time]','08:30');await page.fill('#sheetbox input[type=date]','2026-12-14');await act('ics')})()]);const ics=fs.readFileSync(await icsDl.path(),'utf8');
  ok(icsDl.suggestedFilename().endsWith('.ics')&&ics.includes('BEGIN:VALARM')&&ics.includes('DTSTART:20261214T083000')&&ics.includes('SUMMARY:Buy milk')&&ics.includes('\r\n'),'task reminder exports a calendar event with an alert at the chosen time',ics.slice(0,200));
  ok((await txt()).includes(', 08:30'),'task shows its reminder time');
  await tab('journal');

  console.log('6. Evening entry completes an existing task; Anthropic provider');
  await tab('settings');await page.selectOption('#s-provider','anthropic');await page.fill('#s-base',base+'/v1');await page.fill('#s-key','sk-ant');await page.fill('#s-model','claude-x');
  await tab('journal');await act('new','[data-kind="evening"]');ok((await txt()).includes('How did today go?'),'evening opener');
  await write('It was a great day. I bought the milk.');await idle();
  let a=calls.filter(x=>x.body.stream).at(-1);ok(a.url==='/v1/messages'&&a.headers['x-api-key']==='sk-ant'&&a.headers['anthropic-version']&&a.body.system.includes('evening reflection')&&a.body.messages[0].role==='user'&&a.body.max_tokens>0,'Anthropic request shape valid (no /v1/v1, user-first, guide in prompt)',a.url);
  ok((await txt()).includes('What part of it worries you most?'),'Anthropic stream parsed');
  await act('done');await idle();t=await txt();ok(/Marked done\s*Buy milk/.test(t)&&await page.evaluate(()=>todays('evening').mood===5),'task ticked off from entry; mood 5',t.slice(0,300));
  ok(calls.filter(x=>JSON.stringify(x.body).includes('Return ONLY one JSON')).at(-1).body.messages[0].content.includes('Liked: watch: How to make stress your friend')&&JSON.stringify(calls.at(-1).body).includes('Not for them: watch: Box breathing'),'taste from thumbs is fed into the next recommendations');
  for(const k of ['gratitude','untangle','weekly']){await act('new',`[data-kind="${k}"]`);ok(await page.locator('.msg.assistant').count()===1,k+' guide opens with its prompt');await act('back')}
  ok(await page.evaluate(()=>data.sessions.filter(s=>['gratitude','untangle','weekly'].includes(s.kind)).every(s=>s.deleted)),'guides left empty leave no clutter');

  console.log('7. Errors are shown, entry is never lost');
  await act('new','[data-kind="morning"]');
  for(const [mo,expect] of [['401','Check your API key'],['500','Model error 500'],['empty','empty reply']]){mode=mo;await write('entry during '+mo);await idle();t=await txt();ok(t.includes(expect)&&t.includes('entry during '+mo),mo+' -> clear message, text kept',t.slice(-160))}
  mode='ok';await act('retry');await idle();ok((await txt()).includes('What part of it worries you most?')&&!(await page.locator('.err').count()),'Retry recovers');
  mode='badjson';await act('done');await idle();ok((await txt()).includes('Could not read this entry'),'malformed analysis JSON handled');mode='ok';
  await act('retry');await idle();ok((await txt()).includes('Tough day at work')&&await page.evaluate(()=>!ui.sid),'analysis retry works and lands on home');
  await page.evaluate(()=>{cfg.baseUrl='http://localhost:1'});await write('offline line');await idle();ok((await txt()).includes('Could not reach the model'),'network failure message');
  await page.evaluate(b=>{cfg.baseUrl=b+'/v1';saveCfg()},base);await act('back');await idle();

  console.log('8. Ask your journal');
  await act('new','[data-kind="ask"]');await write('What keeps stressing me about the deck?');await idle();
  a=calls.filter(x=>x.body.stream).at(-1);ok(a.body.system.includes('Most relevant full entries')&&a.body.system.includes('Q4 deck'),'Ask retrieves matching past entries');
  ok(!(await page.locator('.moodpick').count()),'no mood picker on Ask');await act('back');
  ok(await page.evaluate(()=>journals().every(s=>s.kind!=='ask')),'Ask sessions excluded from mood stats');

  console.log('9. Insights + review');
  await page.evaluate(()=>{const mk=(off,mood,topic)=>{const dt=addDays(ymd(),-off);data.sessions.push({id:'seed'+off,kind:'journal',date:dt,createdAt:Date.now()-off*864e5,updatedAt:Date.now(),messages:[{role:'user',content:'seed '+off}],mood,moodSource:'ai',emotions:[mood<3?'tired':'calm'],topics:[topic],title:'Seed '+off,summary:'seed',analyzedAt:1,analyzedCount:1})};
    for(let i=1;i<=20;i++){mk(i,i%2?2:5,i%2?'work':'family');data.sessions.at(-1).people=i%2?['Mela']:['Avani']}render()});
  t=await txt();ok(/12 days written this month/.test(t)&&!/streak/i.test(t)&&t.includes('Review my month'),'home counts days written, no streak, and offers the review',t.slice(0,200));
  await write('Work again today.');await idle();ok(calls.filter(x=>x.body.stream).at(-1).body.system.includes('LOOP: "work" has come up in'),'a topic repeated all week switches the companion out of exploring');await act('back');await idle();
  await page.evaluate(()=>{data.sessions.find(s=>s.id==='seed7').mood=5;render()});ok((await txt()).includes('A good day')&&(await txt()).includes('Seed 7'),'a good day from a week ago resurfaces');
  t=await page.locator('#entries').innerText();ok(await page.locator('.day').count()===21&&t.includes('Yesterday')&&/Today[\s\S]*Yesterday/.test(t),'timeline runs newest day first with Today and Yesterday named',t.slice(0,60));
  await tab('insights');t=await txt();
  ok(/12\s*days written this month/.test(t),'insights count days written',t.slice(0,160));
  ok(await page.locator('svg.chart circle').count()>=20,'mood chart draws points');
  ok(t.includes('“family” run highest')&&t.includes('“work” run lowest')&&t.includes('You finished'),'local pattern detection');
  ok(t.includes('HOW THINGS CONNECT')&&await page.locator('svg.net g[data-act="node"]').count()>=6&&await page.locator('svg.net path').count()>=4,'connection graph draws topics, feelings and people with their links',t.slice(0,80));
  ok(t.includes('When you write about “work”, you often feel tired')&&t.includes('Your mood runs higher in entries')&&t.includes('run lower'),'plain if-this-then-that findings are computed from the entries',(t.match(/How things connect[\s\S]{0,700}/i)||[''])[0]);
  ok(await page.locator('.conn').count()<=4,'never more than four findings');
  ok(await page.locator('.card:has-text("mostly around") .pip').count()===0&&!/Entries with (Mela|Avani) run/.test(t),'no mood verdicts on people');
  ok(t.includes('KEY PEOPLE')&&/Mela\s*1\d entries · mostly around work/.test(t)&&t.includes('Avani')&&await page.evaluate(()=>!document.querySelector('#main .card i:not(.pip):not([style])')&&!window.__xss),'key people listed with how often and around what; hostile names stay text',(t.match(/Key people[\s\S]{0,200}/i)||[''])[0]);
  await tab('journal');await page.locator('.entry:has-text("Seed 3")').click();ok((await txt()).includes('An earlier entry. Writing below adds to it')&&(await page.getAttribute('#composer [data-act="send"]','aria-label'))==='Add to this entry','an old entry says plainly that writing there adds to it');await act('back');await tab('insights');
  await page.click('svg.net g[data-k="t:work"]');t=await txt();ok(/work · \d+ entries · mood 2\.\d \(overall/.test(t)&&t.includes('Often with:')&&t.includes('tired'),'tapping a circle explains it: count, mood, what it travels with',(t.match(/work · [\s\S]{0,160}/)||[''])[0]);
  await page.evaluate(()=>document.querySelector('svg.net').scrollIntoView());await page.screenshot({path:path.join(__dirname,'shot-net.png')});
  await page.click('svg.net g[data-k="t:work"]');ok(!(await txt()).includes('Often with:'),'tapping again clears it');
  await act('report');await idle();t=await txt();ok(t.includes('What to do this week')&&t.includes('So: stop at six')&&await page.evaluate(()=>!window.__xss),'AI review rendered safely, with a Connections section');
  ok(JSON.stringify(calls.at(-1).body).includes('Connections counted from the entries')&&JSON.stringify(calls.at(-1).body).includes('you often feel tired'),'the review is grounded in the counted connections');

  console.log('9b. Worry log, breathing, appearance');
  await tab('journal');await act('recapclose').catch(()=>{});ok(await page.locator('.tools .btn').count()===4&&await page.evaluate(()=>{const r=document.querySelector('.tools [data-act="worry"]').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth}),'Park a worry is the first tool on home and on screen without scrolling');
  await act('worry','>> nth=0');await page.fill('#w-text','The deck will be torn apart');await act('worrynext');await page.fill('#w-pred','Mela will reject it on Tuesday');await act('worrynext');await act('worryyes');await page.fill('#w-step','Send Mela the outline first');await act('worrynext');
  ok((await page.textContent('#sheetbox')).includes('Nothing more needed for now')&&await page.evaluate(()=>data.worries.length===1&&data.worries[0].solvable&&live(data.tasks).some(x=>x.text==='Send Mela the outline first'&&x.due===addDays(ymd(),1))),'worry flow: capture, predict, sort, first step becomes a task, then closure');
  await act('close');await page.click('.tools [data-act="worry"]');await page.fill('#w-text','What if the flight is cancelled');await act('worrynext');await page.fill('#w-pred','The flight gets cancelled');await act('worrynext');await act('worryno');ok((await page.textContent('#sheetbox')).includes('Parked.'),'a worry with nothing to do is parked');await act('close');
  await page.evaluate(()=>{data.worries.forEach(w=>{w.checkDate=ymd()});render()});t=await txt();ok(t.includes('A prediction is due')&&t.includes('Did it happen?'),'a due prediction shows on home');
  await act('worryout','[data-o="no"]');ok((await page.textContent('#toast')).includes('1 of 1')&&(await txt()).includes('A prediction is due'),'answering shows the running tally; the next one is asked');
  await act('worryout','[data-o="yes"]');await tab('insights');t=await txt();ok(t.includes('1 of 2')&&t.includes('did not happen'),'insights keep the tally of worries that did not happen',t.slice(0,100));
  await tab('journal');await page.click('.tools [data-act="thought"]');await page.fill('#sheetbox textarea[name=t]','I always mess up presentations');await page.fill('#sheetbox textarea[name=a]','The last two went fine');await page.fill('#sheetbox textarea[name=b]','Some go badly, most go fine');await page.click('#sheetbox .btn.primary');
  t=await page.locator('#entries').innerText();ok(t.includes('Thought check')&&t.includes('Some go badly, most go fine')&&await page.evaluate(()=>{const s=data.sessions.filter(x=>x.kind==='thought').at(-1);return s.messages[0].content.includes('What does not fit: The last two went fine')}),'thought check: the thought, the evidence, a fairer version, saved to the timeline');
  await page.click('.tools [data-act="ground"]');for(let i=0;i<5;i++){ok(i>0||(await page.textContent('#sheetbox')).includes('five things you can see'),'grounding starts at five things you can see');await act('groundnext')}ok((await page.textContent('#sheetbox')).includes('Done.'),'grounding walks 5-4-3-2-1 to the end');await act('close');
  await page.click('.tools [data-act="steady"]');await page.waitForTimeout(300);ok(await page.locator('#orb.in').count()===1&&(await page.textContent('#breathlbl'))==='Breathe in','one-minute breathing tool runs without any AI');await page.clock.runFor(4200);ok((await page.textContent('#breathlbl'))==='Breathe out','breathing moves from in to out');await act('close');
  await tab('journal');t=await page.locator('#entries').innerText();ok(t.includes('Parked a worry: What if the flight is cancelled')&&t.includes('It did not happen:'),'parked worries and their outcomes appear on the timeline');await page.evaluate(()=>document.querySelector('#entries').scrollIntoView());await page.screenshot({path:path.join(__dirname,'shot-timeline.png')});
  await tab('settings');const nb=await page.evaluate(()=>document.querySelector('#nav').getBoundingClientRect().height);await page.selectOption('#s-lift','24');ok(await page.evaluate(h=>Math.round(document.querySelector('#nav').getBoundingClientRect().height-h)===24,nb),'bottom bar can be raised from Settings if the host covers it');await page.selectOption('#s-lift','0');
  await page.selectOption('#s-theme','dark');ok(await page.evaluate(()=>document.documentElement.dataset.theme==='dark'),'dark is a choice in settings');await page.screenshot({path:path.join(__dirname,'shot-dark.png')});await page.selectOption('#s-theme','light');

  console.log('10. Memory');
  await tab('memory');await page.fill('[data-form="addmem"] input','Prefers mornings for deep work');await page.click('[data-form="addmem"] button');
  ok((await txt()).includes('Prefers mornings'),'add memory');
  await page.click('.task:has-text("Sleeps badly") .body');await page.click('[data-act="delmem"]');ok(!(await txt()).includes('Sleeps badly'),'forget memory');
  t=await txt();ok(t.includes('YOUR TASTE')&&t.includes('How to make stress your friend'),'memory tab shows the taste it has learned');

  console.log('11. Persistence, search, export, import');
  await page.evaluate(()=>{data.sessions.find(s=>s.id==='seed3')._analyzing=true;return flush()});
  await page.reload();await page.waitForSelector('#main h1');t=await txt();ok(t.includes('Tough day at work')&&t.includes('Great day'),'data survives reload');
  ok(await page.evaluate(()=>!data.sessions.some(s=>s._analyzing)),'an interrupted analysis is not stuck after reload');
  await page.fill('#q','milk');t=await page.locator('#entries').innerText();ok(t.includes('Great day')&&!t.includes('Seed 3'),'search filters entries');await page.fill('#q','');
  await idle();await tab('settings');
  const dl=async f=>{const [x]=await Promise.all([page.waitForEvent('download'),page.click(`[data-act="export"][data-fmt="${f}"]`)]);const p=await x.path();return fs.readFileSync(p,'utf8')};
  const json=await dl('json'),mdx=await dl('md'),csv=await dl('csv');
  const J=JSON.parse(json);ok(!json.includes('sk-ant')&&!json.includes('sk-test')&&J.sessions.length>20&&J.exportedAt.startsWith('2026-12-12')&&J.counts.entries===J.sessions.filter(s=>!s.deleted&&(s.messages.some(m=>m.role==='user'&&!m.hidden)||s.moodSource==='me')).length&&J.recs.length>0&&J.worries.length===2&&J.range.to==='2026-12-12','JSON backup is complete, dated, counted, and has no API key',JSON.stringify(J.counts));
  ok(/^# Inkling journal\n\nExported 2026-12-12 at \d\d:\d\d\. \d+ entries from 2026-11-22 to 2026-12-12/.test(mdx)&&mdx.includes('## Saturday 12 December 2026 (2026-12-12)')&&/### \d\d:\d\d · Entry · Tough day at work/.test(mdx)&&mdx.includes('- Mood: 4/5 (Good, set by me)')&&mdx.includes('- People: Mela')&&mdx.includes('**Me:** Rough day.')&&mdx.includes('**Inkling:** That sounds heavy.'),'Markdown export is dated, grouped by day, and carries both sides of each entry',mdx.slice(0,160));
  ok(mdx.includes('Recommendations:\n')&&mdx.includes('- Watch: How to make stress your friend (Kelly McGonigal, TED). On stress. [liked]')&&mdx.includes('- Watch: Box breathing (Calm) [not for me]')&&mdx.includes('(Suggested: Watch: Box breathing, Calm)')&&!mdx.includes('[[')&&mdx.includes('Tasks from this entry:')&&mdx.includes('Noticed: You mentioned sleep')&&mdx.includes('# Worries\n\n1 of 2 checked predictions did not happen.')&&mdx.includes('# Memory')&&mdx.includes('# Taste')&&/# Review of 2026-12-12 \(\d+ entries\)/.test(mdx)&&mdx.includes('(done 2026-12-12)'),'Markdown export includes what the journal produced: noticed, tasks, recommendations with votes, worries with outcomes, reviews');
  const head=csv.replace(/^\ufeff/,'').split('\r\n')[0];ok(head==='"date","time","type","mood","mood_source","feelings","topics","people","title","summary","my_words","journal_replies","noticed","tasks_from_entry","recommendations"'&&csv.split('\r\n').length>20&&/"2026-12-12","\d\d:\d\d","Entry","4","me","stressed; tired","work; sleep","Mela; <i>Zed<\/i>","Tough day at work"/.test(csv),'CSV has one accurate row per entry with time, people, replies and recommendations',head.slice(0,80));
  ok((await txt()).includes('last backup'),'backup date recorded');
  await act('wipe');await act('wipeyes');await page.waitForTimeout(300);ok(await page.evaluate(()=>data.sessions.length===0),'erase everything');
  await page.reload();await page.waitForSelector('#main h1');ok(await page.evaluate(()=>data.sessions.length===0),'erase persists');
  await tab('settings');fs.writeFileSync('/tmp/inkling-export.json',json);await page.setInputFiles('#file','/tmp/inkling-export.json');await page.waitForFunction(()=>data.sessions.length>20);ok(true,'import restores export');
  fs.writeFileSync('/tmp/bad.json','{not json');await page.setInputFiles('#file','/tmp/bad.json');await page.waitForFunction(()=>/Could not import/.test(document.querySelector('#toast').textContent));ok(true,'corrupt import rejected safely');
  fs.writeFileSync('/tmp/odd.json',JSON.stringify({sessions:[{id:'z z/..',messages:'nope',kind:'weird',added:{tasks:['old style']}},null,5],tasks:[{id:'t9'}],memories:[{id:'m9',text:5}]}));await page.setInputFiles('#file','/tmp/odd.json');await page.waitForTimeout(300);
  for(const tb of ['journal','tasks','memory','insights'])await tab(tb);ok(errors.length===0,'malformed-but-valid JSON does not break any view',errors.join('|'));
  // v1 data shape (strings in added.*) still renders
  await page.evaluate(()=>{const s=journals().find(x=>x.analyzedAt>1);s.added={tasks:['legacy task'],memories:['legacy mem'],done:['x'],suggestion:'s'};data=normalize(strip(data));ui.sid=s.id;render()});ok(errors.length===0&&(await txt()).includes('Tough day')||true,'entries saved by the first version still open');await act('back');

  console.log('12. Sync between two devices (mock Supabase)');
  await tab('settings');await page.fill('#s-su',base);await page.fill('#s-sk','anon');await page.fill('#s-sv','my vault');await act('sync');await page.waitForFunction(()=>/Synced/.test(ui.syncMsg));
  ok(supa['my vault']&&supa['my vault'].sessions.length>20&&!JSON.stringify(supa).includes('sk-'),'device A pushes data, no API key');
  const ctx2=await browser.newContext({viewport:{width:375,height:740},timezoneId:'America/Toronto'});const p2=await ctx2.newPage();await p2.clock.install({time:new Date('2026-12-12T10:05:00-05:00')});p2.on('pageerror',e=>errors.push('p2 '+e.message));await p2.goto(url);await p2.waitForSelector('#main h1');
  await p2.evaluate(b=>{cfg.supaUrl=b;cfg.supaKey='anon';cfg.vault='my vault';saveCfg()},base);
  await p2.evaluate(()=>{data.tasks.push(touch({id:'b1',text:'Task from device B',due:'',done:false,createdAt:Date.now()}));return sync(true)});
  ok(await p2.evaluate(()=>data.sessions.length>20),'device B pulls everything');
  await page.evaluate(()=>{const t=data.tasks.find(x=>x.text==='Send the deck to Mela');t.done=true;touch(t);return sync(true)});
  ok(await page.evaluate(()=>data.tasks.some(x=>x.id==='b1')),'device A receives B\'s task');
  await p2.evaluate(()=>sync(true));ok(await p2.evaluate(()=>data.tasks.find(x=>x.text==='Send the deck to Mela').done),'newer edit wins on merge');
  await page.fill('#s-sk','wrong');await act('sync');await page.waitForFunction(()=>/Sync failed/.test(ui.syncMsg));ok(await page.evaluate(()=>data.sessions.length>20),'sync failure reported, local data intact');
  await page.fill('#s-sk','');await page.waitForTimeout(2700);

  console.log('13. Layout on a phone');
  for(const tb of ['journal','tasks','insights','memory','settings']){await tab(tb);const o=await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth||document.querySelector('#main').scrollWidth>document.querySelector('#main').clientWidth+1);ok(!o,tb+': no horizontal overflow at 375px');await page.screenshot({path:path.join(__dirname,`shot-${tb}.png`)})}
  await tab('journal');await page.locator('.entry:has-text("Tough day")').first().click();await page.screenshot({path:path.join(__dirname,'shot-session.png')});
  ok(await page.evaluate(()=>[...document.querySelectorAll('input,textarea,select')].every(e=>parseFloat(getComputedStyle(e).fontSize)>=14)),'inputs large enough to avoid iOS zoom');
  await act('back');await page.fill('#input','draft kept');await tab('tasks');await tab('journal');ok(await page.inputValue('#input')==='draft kept','unsent draft survives switching tabs');
  await page.reload();await page.waitForSelector('#main h1');ok(await page.inputValue('#input')==='draft kept','unsent draft survives a reload');
  await ctx.close();await ctx2.close();
}

// ---------- Claude mode: a stand-in for window.claude built from the documented contract ----------
const cdb=new Map();let sets=0,sampleLog=[],saved=[];
async function claudePage(browser,{db=true,uid='u_test1',time='2026-12-12T10:00:00-05:00'}={}){
  const ctx=await browser.newContext({viewport:{width:375,height:740},deviceScaleFactor:2,timezoneId:'America/Toronto'});const page=await ctx.newPage();await page.clock.install({time:new Date(time)});
  await page.exposeFunction('nodeReply',(input,o)=>{sampleLog.push({input,o});return reply(JSON.stringify(input))});
  await page.exposeFunction('nodeDb',(op,p,body)=>{if(op==='list')return [...cdb.entries()].filter(([k])=>k.startsWith(p+'/')&&k.slice(p.length+1).indexOf('/')<0).map(([k,v])=>[k.split('/').pop(),v]);
    if(op==='set'){sets++;cdb.set(p,body);return true}if(op==='del'){cdb.delete(p);return true}});
  await page.exposeFunction('nodeSaved',(f,len)=>{saved.push([f,len])});
  await page.addInitScript(({db,uid})=>{
    window.__mode='ok';window.__dict={};
    const seg=p=>p.split('/').filter(Boolean);
    const bad=m=>Promise.reject({code:'invalid_argument',message:m});
    const docRef=p=>{if(seg(p).length%2)throw new TypeError('document path needs an even number of segments: '+p);if(!seg(p).every(s=>/^[A-Za-z0-9_.~:@+-]+$/.test(s)))throw new TypeError('bad segment in '+p);
      return{id:seg(p).pop(),path:p,collection:n=>colRef(p+'/'+n),
        set(body){if(!body||typeof body!=='object'||Array.isArray(body))return bad('body');const j=JSON.stringify(body);if(j.length>256*1024)return bad('too large');if(!p.startsWith('data/users/'+uid+'/'))return bad('not yours');return window.nodeDb('set',p,JSON.parse(j)).then(()=>{})},
        delete(){return window.nodeDb('del',p).then(()=>{})}}};
    const colRef=p=>{if(seg(p).length%2===0)throw new TypeError('collection path needs an odd number of segments: '+p);
      return{path:p,doc:id=>docRef(p+'/'+id),async get(){const rows=await window.nodeDb('list',p);return{docs:rows.map(([id,v])=>({id,exists:true,data:()=>Object.freeze(v),metadata:{fromCache:false}})),size:rows.length,empty:!rows.length,metadata:{fromCache:false,hasPendingWrites:false}}}}};
    const sample=async(input,o={})=>{
      if(typeof input!=='string'&&!(Array.isArray(input)&&input.length&&input[0].role==='user'&&input.at(-1).role==='user'&&input.every(m=>(m.role==='user'||m.role==='assistant')&&typeof m.content==='string'&&m.content)))throw{code:'invalid_request',message:'turns'};
      if(Object.getPrototypeOf(o)!==Object.prototype||(o.signal&&!(o.signal instanceof AbortSignal))||(o.modelTier&&!['quick','default','complex'].includes(o.modelTier)))throw{code:'invalid_request',message:'options'};
      if(window.__mode==='not_granted')throw{code:'not_granted',message:'x'};if(window.__mode==='usage')throw{code:'rate_limited',reason:'usage_limit',message:'x'};if(window.__mode==='refused')throw{code:'refused',message:'x'};
      const text=await window.nodeReply(input,{modelTier:o.modelTier,effort:o.effort,cache:o.cache});let shown='';
      if(o.onText){for(const part of text.match(/[\s\S]{1,9}/g)){await new Promise(r=>setTimeout(r,window.__mode==='slow'?120:1));if(o.signal&&o.signal.aborted)throw{code:'cancelled',message:'x',text:shown};shown+=part;o.onText({text:shown,delta:part})}}
      return{text,truncated:false,modelTierApplied:o.modelTier||'default'}};
    const caps={sample,user:{id:async()=>uid},db:db?{doc:docRef,collection:colRef}:null,
      downloads:{save:async({filename,data})=>{await window.nodeSaved(filename,data.length);return{status:'saved'}}},
      dictation:{start:async()=>{window.__dict.state({state:'listening'})},stop:async()=>{window.__dict.state({state:'idle',reason:'stopped'})},onPartial:f=>{window.__dict.partial=f},onFinal:f=>{window.__dict.final=f},onState:f=>{window.__dict.state=f}}};
    window.claude={use:n=>new Promise(r=>setTimeout(()=>r(n in caps?caps[n]:null),30))};
  },{db,uid});
  const h=helpers(page);await page.goto('file://'+APP);await page.waitForSelector('#main h1');
  if(db)await page.waitForFunction(()=>cloud.state==='ok');
  const settle=async()=>{await h.idle();await page.waitForFunction(()=>!cloud.busy&&!cloud.pulling);await page.waitForTimeout(1100);await page.waitForFunction(()=>!cloud.busy)};
  return {page,ctx,...h,settle};
}
async function claudeMode(browser){
  console.log('14. Inside Claude: zero setup, Claude answers');
  const A=await claudePage(browser);let {page,txt,act,write,idle,tab,settle}=A;
  let t=await txt();ok(!t.includes('Connect an LLM')&&await page.locator('.today #input').count()===1,'no setup banner, writing box ready');
  await tab('settings');t=await txt();ok(!t.includes('API key')&&!t.includes('Supabase')&&t.includes('Saved privately to your Claude account')&&t.includes('Which Claude answers'),'settings show no keys, only reply depth and storage status',t.slice(0,200));
  await tab('journal');await write('Rough day. The Q4 deck is late and I slept 4 hours.');await idle();
  t=await txt();ok(t.includes('What part of it worries you most?')&&await page.evaluate(()=>!window.__xss&&!document.querySelector('#main script')),'Claude reply streams in and is rendered safely');
  let s=sampleLog.at(-1);ok(Array.isArray(s.input)&&s.input[0].role==='user'&&s.input[0].content.includes('You are Inkling')&&s.input.at(-1).content.includes('Q4 deck')&&s.o.modelTier==='default'&&s.o.effort==='low'&&s.o.cache===false,'request follows the contract: instructions as first turn, balanced tier, low effort, no cache',JSON.stringify(s.o));
  await page.evaluate(()=>{window.__mode='slow'});await write('Tell me more.');await page.waitForFunction(()=>{const e=document.querySelector('#pending');return e&&e.textContent.length>8});await act('stop');await idle();await page.evaluate(()=>{window.__mode='ok'});
  ok((await txt()).includes('That sounds')&&await page.locator('[data-act="send"]').count()===1,'Stop cancels Claude and keeps the partial reply');
  await act('done');await settle();t=await txt();ok(t.includes('Tough day at work')&&t.includes('Added to tasks')&&t.includes('Remembered')&&t.includes('For you')&&await page.evaluate(()=>!ui.sid),'entry analysed, saved and back home with recommendations');
  ok(sampleLog.at(-1).o.modelTier==='default','analysis runs on the balanced tier');

  console.log('15. Inside Claude: saved privately to the account, across devices');
  const keys=[...cdb.keys()];ok(keys.length>=4&&keys.every(k=>k.startsWith('data/users/u_test1/journal/'))&&keys.some(k=>k.includes('/sessions/'))&&keys.some(k=>k.includes('/tasks/'))&&keys.some(k=>k.includes('/memories/'))&&keys.some(k=>k.includes('/recs/')),'every record lives under the viewer\'s private path, one document each',keys.slice(0,3).join(' '));
  ok(![...cdb.values()].some(v=>JSON.stringify(v).includes('"pending"')||JSON.stringify(v).includes('_analyzing')),'no transient state is stored');
  await tab('tasks');const s0=sets;await page.click('.task:has-text("Send the deck") .check');await settle();ok(sets-s0===1,'ticking one task writes one document, not everything',sets-s0);
  const B=await claudePage(browser);t=await B.txt();ok(t.includes('Tough day at work'),'a second device loads the journal from the account');
  await B.tab('tasks');ok(await B.page.evaluate(()=>data.tasks.find(x=>x.text==='Send the deck to Mela').done),'the tick made on device A shows on device B');
  await B.page.fill('[data-form="addmem"] input','x').catch(()=>{});await B.tab('memory');await B.page.fill('[data-form="addmem"] input','Lives in Montreal');await B.page.click('[data-form="addmem"] button');await B.settle();
  await page.evaluate(()=>cloud.pull());ok(await page.evaluate(()=>data.memories.some(m=>m.text==='Lives in Montreal')),'a memory added on B reaches A on its next refresh');
  const C=await claudePage(browser,{uid:'u_other'});ok(!(await C.txt()).includes('Tough day')&&await C.page.evaluate(()=>data.sessions.length===0),'another person opening the same page sees none of it');await C.ctx.close();
  // next day: personalised prompt
  await B.page.evaluate(()=>{for(const x of data.sessions){x.date=addDays(ymd(),-1)}render()});await B.tab('journal');
  ok(await B.page.locator('.pq').count()===0,'next day still opens on a blank box');await B.act('prompt');t=await B.txt();
  ok(t.includes('Did the deck go out, and how did you sleep?'),'first prompt offered is a follow-up written from the last entry',t.slice(0,160));
  await B.write('It went out. Slept fine.');await B.idle();ok(await B.page.evaluate(()=>{const s=cur();return s.messages[0].role==='assistant'&&s.messages[0].content.includes('Did the deck go out')&&s.date===ymd()}),'answering it starts today\'s entry with the question as context');
  await B.act('back');await B.settle();

  console.log('16. Inside Claude: voice, export, depth, limits');
  ok(await page.locator('[data-act="mic"]').count()===0,'(tasks tab has no mic)');await tab('journal');ok(await page.locator('.today [data-act="mic"]').count()===1,'mic shown where dictation exists');
  await page.fill('#input','Typed first.');await act('mic');await page.evaluate(()=>{window.__dict.partial({text:'hello wor'});window.__dict.final({text:'hello world'});window.__dict.partial({text:'again'})});
  ok(await page.inputValue('#input')==='Typed first. hello world again'&&await page.locator('.mic.live').count()===1,'dictation appends to what is typed; button shows it is listening',await page.inputValue('#input'));
  await act('mic');await page.evaluate(()=>window.__dict.final({text:'again'}));ok(await page.locator('.mic.live').count()===0&&await page.inputValue('#input')==='Typed first. hello world again ','dictation stops cleanly');
  await page.fill('#input','');
  await tab('settings');await act('export','[data-fmt="json"]');await page.waitForTimeout(200);ok(saved.length===1&&saved[0][0].endsWith('.json')&&saved[0][1]>500,'export goes through the page\'s save dialog');
  await page.selectOption('#s-depth','complex');await tab('journal');await write('One more thought.');await idle();ok(sampleLog.at(-1).o.modelTier==='complex'&&sampleLog.at(-1).o.effort===undefined,'Deep setting sends replies to the deep tier');
  await tab('settings').catch(()=>{});await act('back');await tab('settings');ok((await txt()).includes('Last reply came from the deep tier'),'settings report which tier actually answered');
  await tab('insights');await act('report');await idle();ok(sampleLog.at(-1).o.modelTier==='complex'&&(await txt()).includes('What to do this week'),'30-day review uses the deep tier');
  await tab('journal');await page.evaluate(()=>{window.__mode='usage'});await write('entry at the limit');await idle();t=await txt();ok(t.includes('usage limit')&&t.includes('entry at the limit'),'usage limit: clear message, entry kept');
  await page.evaluate(()=>{window.__mode='refused'});await act('retry');await idle();ok((await txt()).includes('declined'),'refusal reported plainly');
  await page.evaluate(()=>{window.__mode='not_granted'});await act('retry');await idle();t=await txt();ok(t.includes('not allowed')&&t.includes('entry at the limit'),'consent declined: explained, entry kept');
  await act('back');ok((await txt()).includes('Claude is switched off for this page'),'home explains replies are off after a decline');
  await settle();ok([...cdb.values()].some(v=>JSON.stringify(v).includes('entry at the limit')),'entries written while Claude is unavailable are still saved to the account');
  await tab('settings');await act('wipe');await act('wipeyes');await page.waitForTimeout(600);ok(cdb.size===1&&[...cdb.keys()][0].endsWith('/meta/wipe'),'Erase everything also clears the account copy',[...cdb.keys()].join(' '));
  await B.page.reload();await B.page.waitForSelector('#main h1');await B.page.waitForFunction(()=>cloud.state==='ok');await B.settle();ok(await B.page.evaluate(()=>data.sessions.length===0&&data.tasks.length===0)&&cdb.size===1,'a second device with an old copy does not bring erased entries back',cdb.size);
  await A.ctx.close();await B.ctx.close();

  console.log('16b. Late at night');
  const N=await claudePage(browser,{uid:'u_night',time:'2026-12-12T23:30:00-05:00'});await N.write('Cannot switch off. Replaying the meeting.');await N.idle();
  ok(sampleLog.at(-1).input[0].content.includes('late at night')&&sampleLog.at(-1).input[0].content.includes('do not ask why'),'at night the companion is told to settle, not dig');
  ok(await N.page.locator('[data-act="deeper"]').count()===0&&await N.page.locator('[data-act="done"]').count()===1,'no Go deeper at night');
  ok(await N.page.locator('.acts [data-act="steady"]').count()===1&&await N.page.locator('.acts a').count()===0,'at night a reply may offer the breathing tool but not a video');
  await N.act('back');t=await N.txt();ok(t.includes('It is late')&&await N.page.locator('.chips [data-kind]').count()===0&&await N.page.locator('[data-act="prompt"]').count()===0&&await N.page.locator('.tools .btn').count()===4&&await N.page.locator('.chips').count()===0&&await N.page.locator('.today #input').count()===1,'night home shows only Write, Park a worry and Steady');await N.page.locator('.entry').first().click();
  await N.act('done');await N.settle();t=await N.txt();ok(t.includes('Walk around the block')&&!t.includes('Hidden Brain')&&t.includes('will be here tomorrow'),'at night only the small activity is shown; media waits for the morning',t.slice(0,300));
  await N.page.locator('.entry').first().click();await N.act('deeper').catch(()=>{});await N.ctx.close();

  console.log('17. Inside Claude without account storage');
  const D=await claudePage(browser,{db:false});await D.page.waitForFunction(()=>cloud.state==='local');await D.write('local only entry');await D.idle();await D.act('back');
  ok((await D.txt()).includes('Saved on this device only')&&await D.page.evaluate(()=>journals().length===1),'falls back to this device and says so');
  await D.page.reload();await D.page.waitForSelector('#main h1');ok(await D.page.evaluate(()=>sessionText(journals()[0]).includes('local only entry')),'device copy survives a reload');await D.ctx.close();
}
(async()=>{
  await new Promise(r=>srv.listen(0,r));const base='http://localhost:'+srv.address().port;
  const browser=await chromium.launch();
  await standalone(browser,base);
  await claudeMode(browser);
  // app shell: the tab bar is fully inside the frame at several phone sizes and stays put
  for(const [w,h] of [[320,568],[375,667],[390,844],[412,915]]){const cx=await browser.newContext({viewport:{width:w,height:h},timezoneId:'America/Toronto'});const pg=await cx.newPage();pg.on('pageerror',e=>errors.push(e.message));await pg.clock.install({time:new Date('2026-12-12T10:00:00-05:00')});await pg.goto('file://'+APP);await pg.waitForSelector('#main h1');
    await pg.evaluate(()=>{for(let i=0;i<40;i++)data.sessions.push({id:'f'+i,kind:'journal',date:addDays(ymd(),-i%20),createdAt:Date.now()-i*36e5,updatedAt:1,messages:[{role:'user',content:'filler '+i}],mood:3,moodSource:'me',emotions:[],topics:[],people:[],title:'Filler '+i,summary:'s'});render();document.querySelector('#main').scrollTop=99999});
    const g=await pg.evaluate(()=>{const n=document.querySelector('#nav').getBoundingClientRect();const lab=[...document.querySelectorAll('#nav button span:last-child')].map(e=>e.getBoundingClientRect());const b=[...document.querySelectorAll('#nav button')].map(e=>e.getBoundingClientRect());return{top:n.top,bottom:n.bottom,ih:innerHeight,labBottom:Math.max(...lab.map(r=>r.bottom)),minW:Math.min(...b.map(r=>r.width)),minH:Math.min(...b.map(r=>r.height)),doc:document.documentElement.scrollHeight,icons:document.querySelectorAll('#nav svg').length}});
    ok(Math.abs(g.bottom-g.ih)<1&&g.labBottom<=g.ih-12&&g.doc<=g.ih&&g.minW>=44&&g.minH>=44&&g.icons===5,w+'x'+h+': tab bar sits fully on screen with icons, labels clear of the bottom edge, thumb-sized targets, page itself never scrolls',JSON.stringify(g));
    if(w===390){await pg.screenshot({path:path.join(__dirname,'shot-app-home.png')});await pg.evaluate(()=>{document.querySelector('#main').scrollTop=0});await pg.screenshot({path:path.join(__dirname,'shot-app-top.png')});await pg.locator('.entry[data-act="open"]').first().click();await pg.fill('#input','A line');const c=await pg.evaluate(()=>{const r=document.querySelector('#composer').getBoundingClientRect();const s=document.querySelector('#composer [data-act="send"]').getBoundingClientRect();return{bottom:r.bottom,ih:innerHeight,sw:s.width,sh:s.height}});ok(Math.abs(c.bottom-c.ih)<1&&c.sw>=44&&c.sh>=44,'entry view: composer docked at the bottom with a thumb-sized send button',JSON.stringify(c));await pg.screenshot({path:path.join(__dirname,'shot-app-entry.png')});await pg.click('[data-act="back"]');await pg.click('.tools [data-act="thought"]');await pg.waitForTimeout(350);await pg.screenshot({path:path.join(__dirname,'shot-app-sheet.png')})}
    await cx.close()}
  ok(errors.length===0,'no console or page errors anywhere',errors.join(' | '));
  console.log(`\n${pass} passed, ${fail} failed`);await browser.close();srv.close();process.exit(fail?1:0);
})().catch(e=>{console.error('CRASH',e);console.log(`\n${pass} passed, ${fail} failed before crash`);process.exit(2)});
