const seed=`CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, age INTEGER, country TEXT); INSERT INTO users VALUES (1,'Larry',28,'US'),(2,'Curly',24,'GB'),(3,'Moe',32,'US'),(4,'Lena',17,'DE'),(5,'Sam',25,'CA'),(6,'Alex',21,NULL); CREATE TABLE students(id INTEGER PRIMARY KEY,name TEXT); INSERT INTO students VALUES(1,'Larry'),(2,'Curly'),(3,'Moe'),(4,'Lena'); CREATE TABLE courses(id INTEGER PRIMARY KEY,name TEXT); INSERT INTO courses VALUES(1,'Advanced DS&A'),(2,'FreeBSD'),(3,'Haskell Monads'),(4,'TypeScript'),(5,'NumPy & Pandas'); CREATE TABLE enrollments(student_id INTEGER,course_id INTEGER); INSERT INTO enrollments VALUES(1,1),(1,2),(1,3),(2,3),(2,4),(3,3),(3,5);`;
let chapters,SQL,ci=0,li=0,expanded=0,code='',done=[],answer=null,msg='',status='',output=[],tab='results',solution=false,menu=false,schema='users';
function cleanEditorDraft(value){return typeof value==='string'&&!/^\s*--\s*(?:Write your SQL here|SQL goes here)\s*$/i.test(value)?value:''}
const $=s=>document.querySelector(s),esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
try{const p=JSON.parse(localStorage.getItem('queryquest-v1')||'{}');done=p.done||[];if(p.ci!==undefined){ci=p.ci;li=p.li;expanded=ci;code=cleanEditorDraft(p.code)}}catch{}
let storageStatus='Progress saves in this browser';
function save(){
 try{localStorage.setItem('queryquest-v1',JSON.stringify({ci,li,code,done}));storageStatus='Saved in this browser'}
 catch{storageStatus='Storage unavailable'}
 const el=document.querySelector('.cloud-state');if(el)el.textContent=storageStatus;
}
function select(c,l){ci=c;li=l;expanded=c;code='';lastDatabase=null;answer=null;msg='';status='';output=[];solution=false;menu=false;save();render()}
function next(){if(li<chapters[ci].lessons.length-1)select(ci,li+1);else if(ci<10)select(ci+1,0)}
function previous(){if(li)select(ci,li-1);else if(ci)select(ci-1,chapters[ci-1].lessons.length-1)}
function complete(){const first=!done.includes(`${ci}-${li}`);if(first)done.push(`${ci}-${li}`);status='success';msg=first?'Correct! Lesson complete. +25 XP':'Correct! You already completed this lesson; your XP is unchanged.';save();celebrateSuccess(first)}
// Grade result values, requested labels/order, and semantic database structure.
const variation = "INSERT INTO users VALUES(7,'Zara',28,'US'),(8,'Leo',17,NULL); UPDATE users SET country='GB' WHERE id=1; UPDATE users SET age=18 WHERE id=4; INSERT INTO students VALUES(5,'Inez'); INSERT INTO courses VALUES(6,'Databases'); INSERT INTO enrollments VALUES(4,2),(2,6);";
function databaseState(d){
 const query=sql=>{const r=d.exec(sql)[0];return r?r.values.map(row=>Object.fromEntries(r.columns.map((c,i)=>[c,row[i]]))):[]};
 const quote=s=>'"'+s.replace(/"/g,'""')+'"';
 const tables=query("SELECT name,sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map(t=>({
  name:t.name,columns:query('PRAGMA table_info('+quote(t.name)+')').map(c=>({...c,type:c.type.toUpperCase()})),
  indexes:query('PRAGMA index_list('+quote(t.name)+')').map(i=>({name:i.origin==='c'?i.name:null,unique:i.unique,origin:i.origin,partial:i.partial,columns:query('PRAGMA index_xinfo('+quote(i.name)+')').map(({seqno,cid,name,desc,coll,key})=>({seqno,cid,name,desc,coll,key}))})).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))),
  foreignKeys:query('PRAGMA foreign_key_list('+quote(t.name)+')'),checks:(t.sql.match(/\bCHECK\s*\(/gi)||[]).length,
  rows:(d.exec('SELECT * FROM '+quote(t.name))[0]?.values||[]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))
 }));
 const other=query("SELECT type,name FROM sqlite_master WHERE type IN ('trigger','view') ORDER BY type,name");
 return JSON.stringify({tables,other});
}
function resultMatches(actual,expected,config){
 if(actual.length!==expected.length)return false;
 return actual.every((r,i)=>{
  const target=expected[i];if(r.columns.length!==target.columns.length)return false;
  if(config.columnNames&&JSON.stringify(r.columns.map(c=>c.toLowerCase()))!==JSON.stringify(target.columns.map(c=>c.toLowerCase())))return false;
  const rows=values=>config.ordered?values:[...values].sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return JSON.stringify(rows(r.values))===JSON.stringify(rows(target.values));
 });
}
function techniqueError(sql,technique){
 // Strip comments and string values so keywords in comments/literals do not count.
 const source=sql.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g,' ').replace(/'(?:''|[^'])*'/g,"''");
 const rules={like:[/\bLIKE\b/i,'Use LIKE for this pattern-matching exercise.'],case:[/\bCASE\b[\s\S]*\bEND\b/i,'Use a CASE expression for this exercise.'],scalar_subquery:[/\(\s*SELECT\b[\s\S]*\bAVG\s*\(/i,'Compute AVG(age) in a scalar subquery instead of hardcoding the average.'],in_subquery:[/\bIN\s*\(\s*SELECT\b/i,'Use IN with a SELECT subquery for this exercise.'],adults_cte:[/\bWITH\s+(?:RECURSIVE\s+)?["`\[]?adults["`\]]?\s*(?:\([^)]*\)\s*)?AS\s*\(/i,'Define a CTE named adults with WITH adults AS (...).'],inner_join:[/\b(?:INNER\s+)?JOIN\b/i,'Use an INNER JOIN (or JOIN) for this exercise.'],three_table_join:[/\bJOIN\b[\s\S]*\bJOIN\b/i,'Join students, enrollments, and courses with two JOIN clauses.'],left_join:[/\bLEFT\s+(?:OUTER\s+)?JOIN\b/i,'Use a LEFT JOIN so students without enrollments remain in the result.']};
 if(technique==='omit_id'){
  const match=source.match(/\bINSERT\s+INTO\s+["`\[]?users["`\]]?\s*\(([^)]+)\)/i);
  if(!match||match[1].split(',').some(c=>c.trim().replace(/["`\[\]]/g,'').toLowerCase()==='id'))return 'Omit id from an explicit INSERT column list so SQLite assigns it.';
 }
 if(rules[technique]&&!rules[technique][0].test(source))return rules[technique][1];
 return '';
}
function gradeSql(candidate,lesson){
 const config=lesson.validation,error=techniqueError(candidate,config.technique);if(error)return {valid:false,message:error};
 for(const extra of ['',variation]){
  let actual,expected;
  try{
   actual=new SQL.Database();actual.run(seed+extra);const before=databaseState(actual);const result=actual.exec(candidate);
   expected=new SQL.Database();expected.run(seed+extra);const wanted=expected.exec(lesson.sql);
   if(config.kind==='mutation'){
    if(databaseState(actual)!==databaseState(expected))return {valid:false,message:'The final database state does not match the assignment. Check the requested columns, constraints, or changed rows; leave unrelated data unchanged.'};
   }else{
    if(databaseState(actual)!==before)return {valid:false,message:'This task only reads data. Remove statements that change tables or records.'};
    if(!resultMatches(result,wanted,config))return {valid:false,message:extra?'This query does not work on a small variation of the practice data. Use the requested conditions and calculations instead of hardcoded answers.':'The result does not match yet. Check the requested columns, rows, aliases, and any required ordering.'};
   }
  }catch(e){return {valid:false,message:extra?'The query fails on a small variation of the data. Write SQL that follows the task rather than depending on today’s row values.':e.message}}
  finally{actual?.close();expected?.close()}
 }
 return {valid:true};
}
let lastDatabase=null;
function execute(submit=false){
 const lesson=chapters[ci].lessons[li];
 if(lesson.type==='quiz'){
  const o=JSON.parse(lesson.sql);if(answer===null){status='error';msg='Choose an answer first.'}
  else if(answer===o.answer){complete();msg+=' '+lesson.explanation}
  else{status='error';msg='Not quite. '+lesson.tip}
  render();return;
 }
 if(!SQL){msg='The SQL engine is still loading. Try again in a moment.';render();return}
 let db;
 try{
  db=new SQL.Database();db.run(seed);output=db.exec(code);lastDatabase=db.export();tab='results';
  if(submit){const result=gradeSql(code,lesson);if(result.valid)complete();else{status='error';msg=result.message}}
  else{status='';msg=output.length?'Query executed successfully.':`Statement executed. ${db.getRowsModified()} row(s) affected. Inspect the run database in the Database tab.`}
 }catch(e){status='error';msg=e.message;output=[];lastDatabase=null}
 finally{db?.close()}
 render();
}
function table(t,{types=false}={}){return `<div class="tablewrap"><table><thead><tr>${t.columns.map((c,i)=>`<th>${esc(c)}${types&&t.types?.[i]?`<span>${esc(t.types[i])}</span>`:''}</th>`).join('')}</tr></thead><tbody>${t.values.map(r=>`<tr>${r.map(v=>`<td>${v===null?'<i>NULL</i>':esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>${!t.values.length?'<p class="empty-table">No rows. This table is empty.</p>':''}</div>`}
function databaseTable(){
 const d=lastDatabase?new SQL.Database(lastDatabase):new SQL.Database();if(!lastDatabase)d.run(seed);
 try{
  const names=d.exec("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")[0].values.map(r=>r[0]);
  if(!names.includes(schema))schema=names[0];
  const info=d.exec('PRAGMA table_info("'+schema+'")')[0];const t=d.exec('SELECT * FROM "'+schema+'"')[0]||{columns:info.values.map(r=>r[1]),values:[]};
  const indexes=d.exec('PRAGMA index_list("'+schema+'")')[0];
  return `<div class="tabletabs">${names.map(k=>`<button class="${schema===k?'on':''}" onclick="schema='${k}';render()">${esc(k)}</button>`).join('')}</div><p class="data-note">${lastDatabase?'Database state after your most recent run.':'Fresh starting database.'}</p>`+table(t)+`<div class="schema-definition"><b>Columns</b><ul>${info.values.map(r=>`<li><code>${esc(r[1])}</code> ${esc(r[2])}${r[5]?' · PRIMARY KEY':''}${r[3]?' · NOT NULL':''}</li>`).join('')}</ul>${indexes?`<b>Indexes</b><ul>${indexes.values.map(r=>`<li>${esc(r[1])}${r[2]?' · UNIQUE':''}</li>`).join('')}</ul>`:''}</div>`;
 }finally{d.close()}
}
function referenceTables(lesson){
 if(!lesson.tables?.length)return '';
 const d=new SQL.Database();d.run(seed);
 try{return `<section class="reference-data" aria-label="Reference data"><h2>Reference data</h2><p class="data-note">These are the actual starting records used by this exercise. Each Run starts fresh.</p>${lesson.tables.map(name=>{
  const info=d.exec('PRAGMA table_info("'+name+'")')[0].values,t=d.exec('SELECT * FROM "'+name+'"')[0];
  return `<div class="reference-table"><h3>${esc(name)}</h3><p class="data-columns">${info.map(r=>`<code>${esc(r[1])}</code> ${esc(r[2])}${r[5]?' · primary key':''}${r[3]?' · required':''}`).join(' &nbsp; / &nbsp; ')}</p>${table(t)}</div>`;
 }).join('')}</section>`}finally{d.close()}
}
function syntaxExample(l){return esc(l.example||'')}
function render(){
const chapter=chapters[ci],lesson=chapter.lessons[li],quiz=lesson.type==='quiz',options=quiz?JSON.parse(lesson.sql):null,key=`${ci}-${li}`,total=chapters.reduce((n,c)=>n+c.lessons.length,0);
const oldPane=$('.lessonpane'),scroll=oldPane?.dataset.lesson===key?oldPane.scrollTop:0;
$('#app').innerHTML=`<div class="study-app">
<header class="study-header"><div class="brand"><b>▱</b>query<span>quest</span><small>SQL</small></div><span class="course-name">SQL foundations <span>Learn. Query. Level up.</span></span><div class="stats"><span class="cloud-state">${storageStatus}</span><strong>ϟ &nbsp; ${done.length*25} XP</strong><span class="level">Level ${Math.floor(done.length/4)+1}</span><a class="sandbox-link" href="/projects/pg-sandbox/" title="Open the PostgreSQL Sandbox: paste a schema and run any query"><span class="long">PostgreSQL </span>Sandbox</a><button class="options-button" onclick="openOptions()" aria-label="Options" title="Options">⚙<span> Options</span></button><span class="avatar">Y</span></div></header>
<nav class="study-toolbar" aria-label="Course navigation"><div class="course-progress"><span class="progress-icon">◈</span><div><b>${done.length} <span>/ ${total} complete</span></b><div class="progress"><i style="width:${done.length/total*100}%"></i></div></div></div><div class="chapter-dots" aria-label="Chapter progress">${chapter.lessons.map((_,j)=>`<button aria-label="Go to lesson ${j+1}: ${esc(chapter.lessons[j].title)}" class="${done.includes(`${ci}-${j}`)?'done':j===li?'selected':''}" onclick="select(${ci},${j})">${done.includes(`${ci}-${j}`)?'✓':''}</button>`).join('')}</div><div class="lesson-selectors"><select aria-label="Chapter" onchange="select(Number(this.value),0)">${chapters.map((c,i)=>`<option value="${i}" ${ci===i?'selected':''}>CH${i+1}: ${esc(c.name)}</option>`).join('')}</select><select aria-label="Lesson" onchange="select(ci,Number(this.value))">${chapter.lessons.map((l,j)=>`<option value="${j}" ${li===j?'selected':''}>L${j+1}: ${esc(l.title)}${done.includes(`${ci}-${j}`)?' ✓':''}</option>`).join('')}</select><button class="nav-arrow" aria-label="Previous lesson" title="Previous lesson" onclick="previous()" ${ci===0&&li===0?'disabled':''}>←</button><button class="nav-arrow next" aria-label="Next lesson" title="Next lesson" onclick="next()" ${ci===10&&li===chapter.lessons.length-1?'disabled':''}>→</button></div></nav>
<main class="study-split"><article class="lessonpane" data-lesson="${key}" aria-label="Lesson content"><div class="lesson-intro"><span class="eyebrow">CHAPTER ${ci+1} · ${esc(chapter.name.toUpperCase())}</span><span class="completion">${done.includes(key)?'✓ Completed':`LESSON ${li+1} OF ${chapter.lessons.length}`}</span></div><h1>${esc(lesson.title)}</h1><p>${esc(lesson.text)}</p>
${lesson.example?`<h2>Worked example</h2><p>This runnable example uses different values or a different target from your assignment. Try it to see the idea, then adapt it.</p><div class="syntax"><span>SQL EXAMPLE</span><pre>${syntaxExample(lesson)}</pre></div>`:''}
${lesson.plan?`<div class="query-plan"><b>Plan for the example query</b><pre>${esc(lesson.plan)}</pre></div>`:''}
${referenceTables(lesson)}
<h2>Assignment <span class="assignment-xp">+25 XP</span></h2><p>${quiz?'Use what you’ve learned to answer the question in the right-hand pane.':'Use the SQL editor to put this concept into practice. You can inspect the practice tables in the Database tab below the editor.'}</p><p class="assignment">${esc(lesson.task)}</p><div class="tasknote"><span>◎</span>${quiz?'Choose an answer, then press Submit.':'Run to inspect your result. Submit to check your answer.'}</div>${!quiz?'<p class="grading-note">Submit also checks a small variation of the data, so use SQL that expresses the task rather than hardcoded result values.</p>':''}<h2>Observe</h2><p>${esc(lesson.observe)}</p><details class="lesson-tip"><summary>Tip</summary><p>${esc(lesson.tip)}</p></details><div class="lessonfooter"><span class="green"></span> ${done.includes(key)?'Lesson complete. Move on when you’re ready.':'Small steps. Real progress.'}</div></article>
<section class="workspace ${quiz?'quiz-workspace':''}" aria-label="Practice workspace">${quiz?`<div class="editorhead"><span class="file-tab">▤ &nbsp; Knowledge check</span><span class="engine">MULTIPLE CHOICE</span></div><div class="quiz"><span class="eyebrow">CHECK YOUR UNDERSTANDING</span><h2>${esc(lesson.task)}</h2>${options.options.map((o,i)=>`<button class="option ${answer===i?'chosen':''}" onclick="answer=${i};msg='';render()"><span>${String.fromCharCode(65+i)}</span>${esc(o)}${answer===i?'<b style="margin-left:auto">✓</b>':''}</button>`).join('')}</div>`:`<div class="editorhead"><span class="file-tab">‹/› &nbsp; main.sql <span class="file-dot">•</span></span><span class="engine"><span class="green"></span>SQLite <button onclick="resetEditor()" aria-label="Reset editor" title="Reset editor">↻</button></span></div><div class="editor"><div class="lines">${code.split('\n').map((_,i)=>`<div>${i+1}</div>`).join('')}</div><textarea aria-label="SQL code editor" spellcheck="false">${esc(code)}</textarea><span class="editorhint">SQL · UTF-8</span></div>`}
<div class="actions"><button class="submit" onclick="execute(true)">▷ &nbsp; Submit</button>${!quiz?'<button class="run" onclick="execute()">▷ &nbsp; Run</button>':''}<button class="solution" onclick="solution=!solution;render()">◎ &nbsp; Solution</button>${!quiz?'<span class="shortcut">⌘ / Ctrl + Enter to run</span>':''}</div>
${solution?`<div class="solutionbox"><button onclick="solution=false;render()" aria-label="Close solution">×</button><b>One possible solution</b><pre>${esc(quiz?options.options[options.answer]:lesson.sql)}</pre><p>${esc(lesson.explanation)}</p></div>`:''}
<div class="console"><div class="tabs"><button class="${tab==='results'?'on':''}" onclick="tab='results';render()">›_ &nbsp; Output ${output[0]?`(${output[0].values.length})`:''}</button><button class="${tab==='schema'?'on':''}" onclick="tab='schema';render()">▱ &nbsp; Database</button><span>Connected &nbsp;<i class="green"></i></span></div><div class="consolebody" role="status" aria-live="polite">${msg?`<div class="feedback ${status}"><span>${status==='success'?'✓':'›'}</span>${esc(msg)}</div>`:''}${tab==='schema'?databaseTable():output.length?output.map(r=>table(r)+`<div class="resultmeta">${r.values.length} rows returned · SQLite</div>`).join(''):`<div class="empty"><span class="terminal">›_</span><b>${quiz?'Ready to test your knowledge?':'Your output appears here.'}</b><p>${quiz?'Choose an answer above, then press Submit.':'Write a query and press Run to see the results.'}</p>${!quiz?'<button onclick="tab=\'schema\';render()">Explore the practice database &nbsp; →</button>':''}</div>`}</div></div><div class="sandboxnote"><span class="green"></span> Practice database · resets with every run</div></section></main></div>`;
$('.lessonpane').scrollTop=scroll;
const editor=$('textarea');if(editor){editor.oninput=()=>{code=editor.value;$('.lines').innerHTML=code.split('\n').map((_,i)=>`<div>${i+1}</div>`).join('');save()};editor.onkeydown=e=>{if(e.key==='Tab'){e.preventDefault();editor.setRangeText('  ',editor.selectionStart,editor.selectionEnd,'end');editor.oninput()}if((e.metaKey||e.ctrlKey)&&e.key==='Enter'){e.preventDefault();execute()}};editor.onscroll=()=>$('.lines').scrollTop=editor.scrollTop;}}
function resetEditor(){code='';lastDatabase=null;output=[];msg='';save();render()}
Promise.all([fetch('curriculum.json').then(r=>r.json()),initSqlJs({locateFile:f=>f.endsWith('.wasm')?'sql/sql-wasm-fixed.wasm':'sql/'+f})]).then(([c,s])=>{chapters=c;SQL=s;render()}).catch(e=>{$('#app').innerHTML='<div style="padding:50px"><h1>Unable to load the learning sandbox</h1><p>Please refresh to try again.</p></div>';console.error(e)});
