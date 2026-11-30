// Local GAS adapter tests. Does NOT claim a live Google/GitHub browser deployment test.
const fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const source=fs.readFileSync(__dirname+'/Code.gs','utf8');
const store=new Map(),props=new Map(),results=[];let seq=1,forceBatchFailure=false,lockDepth=0,lockCalls=0;
class Sheet{
 constructor(name){this.name=name;this.id=seq++;this.rows=[];}
 getMaxRows(){return this.rows.length;}insertRowsAfter(after,count){this.rows.splice(after,0,...Array.from({length:count},()=>Array(this.rows[0].length).fill('')));}
 getSheetId(){return this.id;}getLastRow(){return this.rows.length;}
 getDataRange(){return {getValues:()=>this.rows.map(r=>[...r])};}
 getRange(row,col,n,m){return {
  setValues:v=>{v.forEach((r,i)=>{this.rows[row+i-1]=[...r];});},
  getValues:()=>this.rows.slice(row-1,row-1+n).map(r=>r.slice(col-1,col-1+m)),
  createTextFinder:id=>{const finder={matchEntireCell:()=>finder,matchCase:()=>finder,useRegularExpression:()=>finder,findAll:()=>this.rows.flatMap((r,i)=>i>=row-1&&i<row-1+n&&r[col-1]===id?[{getRow:()=>i+1}]:[]),findNext:()=>{const index=this.rows.findIndex((r,i)=>i>=row-1&&i<row-1+n&&r[col-1]===id);return index<0?null:{getRow:()=>index+1};}};return finder;}
 };}
 setFrozenRows(n){this.frozen=n;}getFrozenRows(){return this.frozen||0;}
}
const archiveStore=new Map(),archiveDb={getSheetByName:n=>archiveStore.get(n),getId:()=>'archive-sheet'},archiveLockDepths=[];
let lockBusy=false,failAfterApply=false,failArchiveBatch=false,dropArchive=false,driveHook=null,driveCreateFailAt=0,driveCreateCount=0,driveRemoveFail=false,driveSeq=1;
const driveFiles=new Map(),driveCalls=[];
const allSheets=()=>[...store.values(),...archiveStore.values()];
const toSigned=buf=>Array.from(buf,b=>b>127?b-256:b);
const Drive={Files:{
 create:(res,blob,args)=>{driveCalls.push({op:'create',lock:lockDepth});
  if(res.mimeType==='application/vnd.google-apps.folder'){const id='folder-'+driveSeq++;driveFiles.set(id,{name:res.name,mime:res.mimeType,bytes:[],parents:[],createdTime:new Date().toISOString()});return {id};}
  driveCreateCount++;if(driveCreateFailAt&&driveCreateCount===driveCreateFailAt)throw Error('simulated drive failure');
  if(driveHook)driveHook();
  const id='file-'+driveSeq++;driveFiles.set(id,{name:res.name,mime:res.mimeType,bytes:Array.from(blob.bytes),parents:res.parents||[],createdTime:new Date().toISOString()});return {id};},
 remove:id=>{driveCalls.push({op:'remove',lock:lockDepth});if(driveRemoveFail)throw Error('simulated remove failure');if(!driveFiles.has(id))throw Error('File not found: '+id);driveFiles.delete(id);},
 list:({q})=>{driveCalls.push({op:'list',lock:lockDepth});const folder=/'([^']+)' in parents/.exec(q)[1];return {files:[...driveFiles.entries()].filter(([,f])=>f.parents.includes(folder)).map(([id,f])=>({id,createdTime:f.createdTime}))};}
}};
const UrlFetchApp={fetch:url=>{driveCalls.push({op:'read',lock:lockDepth});const id=decodeURIComponent(/files\/([^?]+)\?alt=media/.exec(url)[1]),f=driveFiles.get(id);return {getResponseCode:()=>f?200:404,getContent:()=>f?f.bytes:[]};}};
const ScriptApp={getOAuthToken:()=>'mock-oauth-token'};
const db={getSheetByName:n=>store.get(n),insertSheet:n=>{const s=new Sheet(n);store.set(n,s);return s;},getId:()=> 'mock-sheet'};
const context=vm.createContext({console,Date,JSON,Math,Array,Object,Set,Map,Number,String,Boolean,Error,RegExp,unescape,encodeURIComponent,
 PropertiesService:{getScriptProperties:()=>({getProperty:k=>props.get(k)||null,setProperty:(k,v)=>props.set(k,v),deleteProperty:k=>props.delete(k)})},
 SpreadsheetApp:{openById:id=>id==='mock-sheet'?db:archiveDb,flush:()=>{}},LockService:{getScriptLock:()=>({tryLock:()=>{if(lockBusy)return false;assert.equal(lockDepth,0,'no nested lock');lockDepth++;lockCalls++;return true;},releaseLock:()=>{lockDepth--;assert.equal(lockDepth,0);}})},
 Utilities:{getUuid:()=>crypto.randomUUID(),base64EncodeWebSafe:s=>Buffer.from(s).toString('base64url'),base64DecodeWebSafe:s=>Array.from(Buffer.from(s,'base64url')),newBlob:(b,mime,name)=>({getDataAsString:()=>Buffer.from(b).toString(),bytes:b,mime,name}),base64Decode:s=>toSigned(Buffer.from(s,'base64')),base64Encode:b=>Buffer.from(Array.from(b,x=>x&255)).toString('base64'),computeDigest:(alg,s)=>toSigned(crypto.createHash('sha256').update(s,'utf8').digest()),DigestAlgorithm:{SHA_256:'SHA_256'},Charset:{UTF_8:'UTF_8'}},
 ContentService:{MimeType:{JSON:'application/json'},createTextOutput:s=>({setMimeType:()=>s})},
 Sheets:{Spreadsheets:{create:()=>{archiveStore.set('변경이력보관',new Sheet('변경이력보관'));return {spreadsheetId:'archive-sheet'};},batchUpdate:({requests},ssid)=>{
  if(ssid==='archive-sheet'){if(failArchiveBatch)throw Error('simulated archive failure');archiveLockDepths.push(lockDepth);if(dropArchive)return {};}
  if(forceBatchFailure&&ssid!=='archive-sheet')throw Error('simulated transport failure');
  const draft=new Map(allSheets().map(s=>[s.id,s.rows.map(r=>[...r])]));
  requests.forEach(req=>{if(req.deleteDimension){const r=req.deleteDimension.range;draft.get(r.sheetId).splice(r.startIndex,r.endIndex-r.startIndex);return;}const v=req.updateCells||req.appendCells,sid=v.sheetId||v.start.sheetId,target=draft.get(sid);
   const rows=v.rows.map(r=>r.values.map(c=>{const x=c.userEnteredValue;return x.stringValue??x.numberValue??x.boolValue??'';}));
   if(req.appendCells)target.push(...rows);else rows.forEach((r,i)=>target[v.start.rowIndex+i]=r);
  });for(const s of allSheets())s.rows=draft.get(s.id);if(failAfterApply&&ssid!=='archive-sheet'){failAfterApply=false;throw Error('simulated transport failure after apply');}return {};
 }}}, Drive,UrlFetchApp,ScriptApp, assert,crypto,results, performance, getLockDepth:()=>lockDepth, getLockCalls:()=>lockCalls});
// Production crypto is tested at full work factor; auth flow adapter uses 100 rounds for speed.
vm.runInContext(source.replace('PASSWORD_ITERATIONS: 600000','PASSWORD_ITERATIONS: 100'),context);
function run(label,fn){try{fn();results.push({test:label,result:'PASS'});}catch(e){results.push({test:label,result:'FAIL',error:e.stack});throw e;}}
function eval_(s){return vm.runInContext(s,context);}
props.set('SPREADSHEET_ID','mock-sheet');props.set('BOOTSTRAP_ADMIN_ID','admin');props.set('BOOTSTRAP_ADMIN_PASSWORD','Demo-only-secret!123');
run('setup: 10 exact headers, bootstrap password removed, private photo folder created',()=>{eval_('setup()');assert.equal(store.size,10);assert.ok(props.get('PHOTO_FOLDER_ID'));assert.equal(props.has('BOOTSTRAP_ADMIN_PASSWORD'),false);});
run('SHA256 / HMAC / Unicode PBKDF2 against Node crypto',()=>{
 for(const s of ['', 'abc','한글 시연','a'.repeat(500)])assert.equal(eval_(`hex_(sha_(utf8_(${JSON.stringify(s)})))`),crypto.createHash('sha256').update(s).digest('hex'));
 assert.equal(eval_("hex_(hmac_(utf8_('키'),utf8_('메시지')))"),crypto.createHmac('sha256','키').update('메시지').digest('hex'));
 for(const count of [1,2,1000])assert.equal(eval_(`pbkdf2_(utf8_('암호'),utf8_('소금'),${count})`),crypto.pbkdf2Sync('암호','소금',count,32,'sha256').toString('hex'));
});
run('PBKDF2 production 600,000 rounds vector',()=>{
 const start=performance.now();const got=eval_("pbkdf2_(utf8_('test-password'),utf8_('test-salt'),600000)");assert.equal(got,crypto.pbkdf2Sync('test-password','test-salt',600000,32,'sha256').toString('hex'));context.fullKdfMs=performance.now()-start;
});
eval_("var adminLogin=login_({siteId:'admin',password:'Demo-only-secret!123'});var admin=auth_(adminLogin.token);var rid=()=>Utilities.getUuid();var call=(a,q)=>mutate_(a,{requestId:rid(),author:'시연 작성자',...q});");
run('create accounts / sanitized output',()=>{eval_("for(const id of ['A','B']){const out=call(admin,{action:'accountSave',id,data:{siteName:'가상 '+id,role:'site',active:true,deleted:false,password:'Demo-site-password!'}});assert.equal(out.passwordHash,undefined);}var aLogin=login_({siteId:'A',password:'Demo-site-password!'}),bLogin=login_({siteId:'B',password:'Demo-site-password!'}),a=auth_(aLogin.token),b=auth_(bLogin.token);");});
run('account conflict never returns hash or salt',()=>eval_("try{call(admin,{action:'accountSave',id:'A',expectedVersion:999,data:{siteName:'가상 A',role:'site',active:true,deleted:false}});assert.fail('expected conflict');}catch(e){assert.equal(e.appCode,'CONFLICT');assert.equal(e.details.current.passwordHash,undefined);assert.equal(e.details.current.salt,undefined);}"));
run('empty menu data',()=>eval_("assert.equal(sync_(a,{entity:'menus'},false).items.length,0)"));
run('new local menu cannot become common',()=>eval_("assert.throws(()=>call(a,{action:'save',entity:'menus',data:{name:'X',scope:'all',weightBasis:'배식'}}),e=>e.appCode==='FORBIDDEN')"));
run('menu missing guide / long name / duplicate code',()=>eval_("var menu=call(a,{action:'save',entity:'menus',data:{name:'[가상] '+ '긴메뉴'.repeat(30),recipeCode:'A-001',weightBasis:'배식',guideG:null}});assert.equal(menu.guideG,null);assert.throws(()=>call(a,{action:'save',entity:'menus',data:{name:'중복',recipeCode:'A-001',weightBasis:'배식'}}),e=>e.appCode==='VALIDATION');"));
run('record does not overwrite guide / measurement privacy',()=>eval_("var measure=call(a,{action:'save',entity:'measurements',data:{menuId:menu.id,actualG:90,weightBasis:'배식',measuredOn:'2026-11-18'}});assert.equal(detail_(a,'menus',menu.id).guideG,null);assert.equal(sync_(b,{entity:'measurements'},false).items.length,0);assert.throws(()=>detail_(b,'measurements',measure.id),e=>e.appCode==='FORBIDDEN');"));
run('actual zero distinct from missing / mismatched weight / no tolerance',()=>eval_("assert.equal(ratio_({guideG:100,weightBasis:'배식'},{actualG:0,weightBasis:'배식'},'A').ratio,0);assert.equal(ratio_({},null,'A').label,'미입력');assert.equal(ratio_({guideG:0,weightBasis:'배식'},{actualG:50,weightBasis:'배식'},'A').ratio,null);assert.equal(ratio_({guideG:100,weightBasis:'조리 전'},{actualG:50,weightBasis:'배식'},'A').label,'기준 확인 필요');assert.equal(ratio_({guideG:100,weightBasis:'배식'},{actualG:50,weightBasis:'배식'},'A').label,'편차 미설정');"));
run('recipe + materials / cross-site denied / read and copy',()=>eval_("var type=call(admin,{action:'save',entity:'types',data:{name:'고추장류',sortOrder:0}});var recipe=call(a,{action:'save',entity:'recipes',data:{menuId:menu.id,name:'[가상] 소스',typeId:type.id,baseServings:100,container:'2바트',mainIngredientId:'main'},ingredients:[{id:'main',name:'고추장',quantity:14,unit:'kg',required:true},{name:'물',quantity:4,unit:'L',required:true},{name:'후추',quantity:null,quantityText:'조금',unit:'',required:false}]});assert.equal(detail_(b,'recipes',recipe.id).ingredients.length,3);assert.throws(()=>call(b,{action:'save',entity:'recipes',id:recipe.id,expectedVersion:recipe.version,data:{name:'침범'},ingredients:recipe.ingredients}),e=>e.appCode==='FORBIDDEN');assert.throws(()=>call(b,{action:'copyRecipe',id:recipe.id}),e=>e.appCode==='FORBIDDEN');var bMenu=call(b,{action:'save',entity:'menus',data:{name:'B 사업장 메뉴',weightBasis:'배식'}});var copied=call(b,{action:'copyRecipe',id:recipe.id,menuId:bMenu.id});assert.equal(copied.menuId,bMenu.id);assert.equal(copied.ownerSite,'B');assert.notEqual(copied.ingredients[0].id,recipe.ingredients[0].id);assert.equal(copied.copiedFrom,recipe.id);"));
run('bad unit rejected / quantityless ingredient and dimensional scaling',()=>eval_("assert.throws(()=>call(a,{action:'save',entity:'recipes',id:recipe.id,expectedVersion:recipe.version,data:{},ingredients:[{name:'물',quantity:1,unit:'컵',required:true}]}),e=>e.appCode==='VALIDATION');var sc=scale_(recipe,recipe.ingredients,200);assert.equal(sc.ingredients[0].scaledQuantity,28);assert.equal(sc.ingredients[1].mainRatioPct,null);assert.equal(sc.ingredients[2].scaledQuantity,null);"));
run('optimistic version conflict / ingredient deletion tombstone',()=>eval_("var edited=call(a,{action:'save',entity:'recipes',id:recipe.id,expectedVersion:recipe.version,data:{name:'수정 소스'},ingredients:recipe.ingredients.slice(0,2)});assert.equal(edited.version,2);assert.throws(()=>call(a,{action:'save',entity:'recipes',id:recipe.id,expectedVersion:recipe.version,data:{},ingredients:recipe.ingredients}),e=>e.appCode==='CONFLICT');assert.equal(read_('레시피재료').filter(i=>i.recipeId===recipe.id&&i.deleted).length,1);recipe=edited;"));
run('admin soft delete / restore and reference integrity',()=>eval_("assert.throws(()=>call(b,{action:'delete',entity:'recipes',id:recipe.id,expectedVersion:recipe.version,deleteReason:'x'}),e=>e.appCode==='FORBIDDEN');assert.throws(()=>call(a,{action:'delete',entity:'recipes',id:recipe.id,expectedVersion:recipe.version}),e=>e.appCode==='VALIDATION');var del=call(admin,{action:'delete',entity:'recipes',id:recipe.id,expectedVersion:recipe.version,deleteReason:'테스트 삭제'});assert.throws(()=>detail_(a,'recipes',recipe.id),e=>e.appCode==='NOT_FOUND');recipe=call(admin,{action:'restore',entity:'recipes',id:recipe.id,expectedVersion:del.version});assert.equal(detail_(a,'recipes',recipe.id).ingredients.length,2);assert.throws(()=>call(admin,{action:'delete',entity:'menus',id:menu.id,expectedVersion:menu.version}),e=>e.appCode==='VALIDATION');"));
run('idempotent retry / request ID reuse rejection',()=>eval_("var req={action:'save',requestId:rid(),author:'작성자',entity:'measurements',data:{menuId:menu.id,actualG:95,weightBasis:'배식',measuredOn:'2026-11-18'}};var once=mutate_(a,req),twice=mutate_(a,req);assert.equal(once.id,twice.id);assert.throws(()=>mutate_(a,{...req,data:{...req.data,actualG:96}}),e=>e.appCode==='REQUEST_REUSED');"));
run('common menu site tolerance changes only own override',()=>eval_("var common=call(admin,{action:'save',entity:'menus',data:{name:'공통 가상',guideG:100,weightBasis:'배식',scope:'all'}});common=call(a,{action:'setTolerance',id:common.id,expectedVersion:common.version,tolerancePct:10});assert.equal(JSON.parse(common.siteTolerancesJson).A,10);assert.equal(common.guideG,100);assert.throws(()=>call(a,{action:'setTolerance',id:common.id,expectedVersion:common.version,ownerSite:'B',tolerancePct:20}),e=>e.appCode==='FORBIDDEN');"));
run('imports preview / skip duplicate / error row / explicit overwrite',()=>eval_("var importRows=[{mode:'newMenu',policy:'skip',unit:'g',data:{name:'업로드',recipeCode:'UPLOAD-1',weightBasis:'배식',guideG:100}},{mode:'newMenu',policy:'skip',unit:'kg',data:{name:'단위오류',weightBasis:'배식'}},{mode:'newMenu',policy:'skip',data:{name:menu.name,recipeCode:'A-001',weightBasis:'배식'}},{mode:'updateMenu',policy:'update',data:{name:'ID없음',weightBasis:'배식'}}];var imp=call(a,{action:'importCommit',rows:importRows});assert.equal(imp.success,1);assert.equal(imp.excluded,1);assert.equal(imp.errors,2);"));
run('formula text is stored as literal / secret fields absent in history',()=>eval_("var literal=call(a,{action:'save',entity:'menus',data:{name:'=IMPORTXML(가상)',weightBasis:'배식'}});assert.equal(detail_(a,'menus',literal.id).name,'=IMPORTXML(가상)');assert.equal(JSON.stringify(read_('변경이력')).includes('Demo-site-password!'),false);assert.equal(JSON.stringify(read_('변경이력')).includes('passwordHash'),false);"));
run('atomic batch failure leaves menu and audit unchanged',()=>{
 const snap=JSON.stringify([...store.values()].map(s=>s.rows));forceBatchFailure=true;
 assert.throws(()=>eval_("call(a,{action:'save',entity:'menus',data:{name:'실패예정',weightBasis:'배식'}})"));forceBatchFailure=false;assert.equal(JSON.stringify([...store.values()].map(s=>s.rows)),snap);
});
run('5 failed logins lock account / expired session denied',()=>eval_("for(let i=0;i<5;i++)assert.throws(()=>login_({siteId:'B',password:'wrong-password'}),e=>e.appCode==='LOGIN_FAILED');assert.throws(()=>login_({siteId:'B',password:'Demo-site-password!'}),e=>e.appCode==='LOCKED');var sess=read_('세션').find(s=>s.accountId==='B');sess.expiresAt='2000-01-01T00:00:00.000Z';commit_([{sheet:'세션',value:sess}]);assert.throws(()=>auth_(bLogin.token),e=>e.appCode==='UNAUTHORIZED');"));
run('session invalidated on account update / last admin protected',()=>eval_("var aa=find_('사업장계정','A',false);call(admin,{action:'accountSave',id:'A',expectedVersion:aa.version,data:{siteName:'A 수정',role:'site',active:true,deleted:false}});assert.throws(()=>auth_(aLogin.token),e=>e.appCode==='UNAUTHORIZED');assert.throws(()=>call(admin,{action:'accountSave',id:'admin',expectedVersion:admin.version,data:{siteName:'관리자',role:'site',active:true,deleted:false}}),e=>e.appCode==='VALIDATION');a=auth_(login_({siteId:'A',password:'Demo-site-password!'}).token);"));
run('paginated delta sync, signed cursor, tombstone, write during paging',()=>eval_("var bulk=[];for(let i=0;i<1210;i++)bulk.push({sheet:'메뉴',value:{...common,id:'page-'+i,recipeCode:'PAGE-'+i,updatedAt:stamp_()}});commit_(bulk);var page=sync_(a,{entity:'menus'},false);assert.equal(page.items.length,1000);assert.ok(page.nextCursor);assert.throws(()=>sync_(b,{entity:'menus',cursor:page.nextCursor},false),e=>e.appCode==='VALIDATION');assert.throws(()=>sync_(a,{entity:'menus',cursor:page.nextCursor+'x'},false),e=>e.appCode==='BAD_CURSOR');var changed=call(admin,{action:'save',entity:'menus',id:'page-1209',expectedVersion:common.version,data:{name:'도중수정'}});var total=page.items.length;while(page.nextCursor){page=sync_(a,{entity:'menus',cursor:page.nextCursor},false);total+=page.items.length;}var delta=sync_(a,{entity:'menus',since:page.checkpoint},false);assert.ok(delta.items.some(r=>r.id===changed.id));var gone=call(admin,{action:'delete',entity:'menus',id:changed.id,expectedVersion:changed.version});var deletion=sync_(a,{entity:'menus',since:page.checkpoint},false);assert.ok(deletion.items.find(r=>r.id===gone.id).deleted);"));
run('backup excludes another site records/recipes',()=>eval_("var backup=sync_(a,{entity:'recipes'},true);assert.ok(backup.items.every(x=>x.ownerSite==='A'));assert.ok(backup.items.every(x=>Array.isArray(x.ingredients)));"));
run('POST envelope rejects malformed JSON, missing tokens, unknown routes',()=>eval_("assert.equal(JSON.parse(doPost({postData:{contents:'bad'}})).ok,false);assert.equal(JSON.parse(doPost({postData:{contents:JSON.stringify({action:'sync',entity:'menus'})}})).ok,false);assert.equal(JSON.parse(doPost({postData:{contents:JSON.stringify({action:'unknown',token:adminLogin.token})}})).error.code,'BAD_ACTION');"));
run('expired first lock: failures 1,2,3,4,5 then second lock',()=>eval_(`
 var lockedB=find_('사업장계정','B',false);lockedB.lockedUntil='2000-01-01T00:00:00.000Z';commit_([{sheet:'사업장계정',value:lockedB}]);
 for(let i=1;i<=5;i++){
  assert.throws(()=>login_({siteId:'B',password:'wrong-password'}),e=>e.appCode==='LOGIN_FAILED');
  const latest=find_('사업장계정','B',false);assert.equal(latest.failures,i);
  if(i<5)assert.equal(latest.lockedUntil,null);else assert.ok(latest.lockedUntil>now_());
 }
 assert.throws(()=>login_({siteId:'B',password:'Demo-site-password!'}),e=>e.appCode==='LOCKED');
`));
run('expired lock followed by success clears failure count and lock',()=>eval_(`
 var lockedB=find_('사업장계정','B',false);lockedB.lockedUntil='2000-01-01T00:00:00.000Z';commit_([{sheet:'사업장계정',value:lockedB}]);
 bLogin=login_({siteId:'B',password:'Demo-site-password!'});b=auth_(bLogin.token);
 assert.equal(find_('사업장계정','B',false).failures,0);assert.equal(find_('사업장계정','B',false).lockedUntil,null);
`));
run('all 10 read routes acquire no lock and write no cells',()=>{
 const before=lockCalls,snap=JSON.stringify([...store.values()].map(s=>s.rows));eval_(`
 for(const q of [
  {action:'me'},{action:'sites'},{action:'sync',entity:'menus'},{action:'backup',entity:'recipes'},
  {action:'detail',entity:'menus',id:menu.id},{action:'history',entity:'menus',id:menu.id},
  {action:'scaleRecipe',id:recipe.id,targetServings:200},{action:'compareMeasurement',id:measure.id},
  {action:'accounts'},{action:'importPreview',rows:[{mode:'newMenu',policy:'skip',data:{name:'미리보기만',weightBasis:'배식'}}]}
 ])assert.equal(JSON.parse(doPost({postData:{contents:JSON.stringify({...q,token:adminLogin.token})}})).ok,true);
 `);assert.equal(lockCalls,before);assert.equal(JSON.stringify([...store.values()].map(s=>s.rows)),snap);
});
run('login hash outside lock / latest failure count reread inside lock',()=>eval_(`
 var originalPassword=password_;var originalCommit=commit_;var checked=false;
 password_=function(...args){assert.equal(getLockDepth(),0);const hashed=originalPassword(...args);const latest=find_('사업장계정','B',false);latest.failures=3;originalCommit([{sheet:'사업장계정',value:latest}]);return hashed;};
 commit_=function(changes){assert.equal(getLockDepth(),1);checked=true;return originalCommit(changes);};
 try{assert.throws(()=>login_({siteId:'B',password:'bad-password'}),e=>e.appCode==='LOGIN_FAILED');assert.equal(find_('사업장계정','B',false).failures,4);assert.equal(checked,true);}
 finally{password_=originalPassword;commit_=originalCommit;}
 login_({siteId:'B',password:'Demo-site-password!'});
`));
run('password/authVersion change during hashing cannot issue stale session',()=>eval_(`
 var originalPassword=password_,sessionsBefore=read_('세션').length;
 password_=function(...args){const hashed=originalPassword(...args),latest=find_('사업장계정','B',false);latest.authVersion++;commit_([{sheet:'사업장계정',value:latest}]);return hashed;};
 try{assert.throws(()=>login_({siteId:'B',password:'Demo-site-password!'}),e=>e.appCode==='LOGIN_RETRY');assert.equal(read_('세션').length,sessionsBefore);}
 finally{password_=originalPassword;}
`));
run('new lock during hashing is respected even for correct password',()=>eval_(`
 var originalPassword=password_;
 password_=function(...args){const hashed=originalPassword(...args),latest=find_('사업장계정','B',false);latest.failures=5;latest.lockedUntil=new Date(Date.now()+60000).toISOString();commit_([{sheet:'사업장계정',value:latest}]);return hashed;};
 try{assert.throws(()=>login_({siteId:'B',password:'Demo-site-password!'}),e=>e.appCode==='LOCKED');}
 finally{password_=originalPassword;const latest=find_('사업장계정','B',false);latest.failures=0;latest.lockedUntil=null;commit_([{sheet:'사업장계정',value:latest}]);}
`));
run('auth and logout calculate token hash exactly once',()=>eval_(`
 var tempLogin=login_({siteId:'B',password:'Demo-site-password!'}),originalTokenHash=tokenHash_,hashCalls=0;
 tokenHash_=function(t){hashCalls++;return originalTokenHash(t);};
 try{auth_(tempLogin.token);assert.equal(hashCalls,1);hashCalls=0;dispatch_({action:'logout',token:tempLogin.token});assert.equal(hashCalls,1);assert.throws(()=>auth_(tempLogin.token),e=>e.appCode==='UNAUTHORIZED');}
 finally{tokenHash_=originalTokenHash;}
`));
run('write route authenticates under lock and rejects revoked session',()=>eval_(`
 var originalAuth=auth_,originalMutate=mutate_,writeSeen=false;
 auth_=function(...args){assert.equal(getLockDepth(),1);return originalAuth(...args);};
 mutate_=function(...args){assert.equal(getLockDepth(),1);writeSeen=true;return originalMutate(...args);};
 try{dispatch_({action:'save',token:adminLogin.token,entity:'menus',requestId:rid(),author:'잠금검증',data:{name:'락안저장',weightBasis:'배식'}});assert.equal(writeSeen,true);assert.throws(()=>dispatch_({action:'save',token:tempLogin.token}),e=>e.appCode==='UNAUTHORIZED');}
 finally{auth_=originalAuth;mutate_=originalMutate;}
`));
run('mutate and idempotent replay never scan audit or receipt table',()=>eval_(`
 var originalRead=read_,request={action:'save',entity:'menus',requestId:rid(),author:'영수증검증',data:{name:'소형영수증',weightBasis:'배식'}};
 read_=function(name){assert.notEqual(name,'변경이력');assert.notEqual(name,'완료영수증');return originalRead(name);};
 try{const first=mutate_(admin,request),second=mutate_(admin,request);assert.equal(first.id,second.id);}
 finally{read_=originalRead;}
`));
run('legacy receipts migrate once / retries preserved / setup repeat safe',()=>eval_(`
 var legacyReq={action:'save',entity:'menus',requestId:rid(),author:'과거요청',data:{name:'과거',weightBasis:'배식'}};
 commit_([{sheet:'변경이력',value:{id:uid_(),updatedAt:now_(),actorId:admin.id,ownerSite:admin.ownerSite,requestId:legacyReq.requestId,requestHash:requestHash_(legacyReq),operation:'receipt',resultJson:JSON.stringify({id:'legacy-result',version:1})}}]);
 props_().deleteProperty('RECEIPTS_SCHEMA_VERSION');const migrated=setup();assert.equal(migrated.receiptsMigrated,1);
 assert.equal(mutate_(admin,legacyReq).id,'legacy-result');const count=read_('완료영수증').length;assert.equal(setup().receiptsMigrated,0);assert.equal(read_('완료영수증').length,count);
`));
run('sync watermark excludes reserved but uncommitted write, then includes it',()=>eval_(`
 var beforeWatermark=watermark_(),reserved=stamp_(),pending={...common,id:uid_(),name:'아직미저장',updatedAt:reserved};
 const early=sync_(admin,{entity:'menus',since:beforeWatermark},false);assert.equal(early.checkpoint,beforeWatermark);assert.equal(early.items.length,0);
 commit_([{sheet:'메뉴',value:pending}]);const late=sync_(admin,{entity:'menus',since:early.checkpoint},false);assert.ok(late.items.some(r=>r.id===pending.id));
`));
run('session cleanup removes expired/revoked only and preserves live tokens',()=>eval_(`
 var live=login_({siteId:'B',password:'Demo-site-password!'});var expiredId=uid_(),revokedId=uid_();
 commit_([{sheet:'세션',value:{id:expiredId,accountId:'B',expiresAt:'2000-01-01T00:00:00.000Z',revoked:false}},{sheet:'세션',value:{id:revokedId,accountId:'B',expiresAt:'2099-01-01T00:00:00.000Z',revoked:true}}]);
 const removed=cleanupSessions();assert.ok(removed.deleted>=2);assert.equal(rowById_('세션',expiredId),null);assert.equal(rowById_('세션',revokedId),null);assert.equal(auth_(live.token).id,'B');assert.equal(auth_(adminLogin.token).id,'admin');
`));
run('measureLogin produces timings without credentials and removes temporary records',()=>eval_(`
 props_().setProperty('MEASURE_LOGIN_ITERATIONS','10000');const beforeAccounts=read_('사업장계정').length,beforeSessions=read_('세션').length;
 const timing=measureLogin();assert.equal(timing.iterations,10000);for(const k of ['accountReadMs','hashMs','lockWaitMs','lockedMs','totalMs'])assert.ok(Number.isFinite(timing[k])&&timing[k]>=0);
 assert.equal(timing.includesBrowserNetwork,false);assert.equal(JSON.stringify(timing).includes('password'),false);assert.equal(JSON.stringify(timing).includes('token'),false);
 assert.equal(read_('사업장계정').length,beforeAccounts);assert.equal(read_('세션').length,beforeSessions);props_().deleteProperty('MEASURE_LOGIN_ITERATIONS');
`));
run('session cleanup batch limit preserves all live sessions',()=>eval_(`
 const rows=[];for(let i=0;i<105;i++)rows.push({sheet:'세션',value:{id:'expired-batch-'+i,accountId:'B',expiresAt:'2000-01-01T00:00:00.000Z',revoked:false}});commit_(rows);
 const first=cleanupSessions();assert.equal(first.deleted,100);assert.equal(first.remainingEligible,5);assert.equal(auth_(adminLogin.token).id,'admin');
 const second=cleanupSessions();assert.equal(second.deleted,5);assert.equal(second.remainingEligible,0);
`));
run('measureLogin failure also removes temporary account and session',()=>eval_(`
 (()=>{
 props_().setProperty('MEASURE_LOGIN_ITERATIONS','10000');const beforeAccounts=read_('사업장계정').length,beforeSessions=read_('세션').length,originalLogin=login_;
 login_=function(...args){originalLogin(...args);throw new Error('simulated after session commit');};
 try{assert.throws(()=>measureLogin());assert.equal(read_('사업장계정').length,beforeAccounts);assert.equal(read_('세션').length,beforeSessions);}
 finally{login_=originalLogin;props_().deleteProperty('MEASURE_LOGIN_ITERATIONS');}
 })();
`));

run('deleteRows stable ID resolution, frozen/reserved rows and invalid targets protected',()=>eval_(`(()=>{
 const sh=db_().getSheetByName('세션');const first={id:'protect-first',expiresAt:'2000-01-01T00:00:00.000Z'},second={id:'protect-second',expiresAt:'2000-01-01T00:00:00.000Z'};
 commit_([{sheet:'세션',value:first},{sheet:'세션',value:second}]);const stale=rowById_('세션',second.id);
 locked_(()=>deleteRows_('세션',[rowById_('세션',first.id)]));locked_(()=>deleteRows_('세션',[stale]));assert.equal(rowById_('세션',second.id),null);
 assert.throws(()=>locked_(()=>deleteRows_('메뉴',[menu])),e=>e.appCode==='VALIDATION');
 assert.throws(()=>locked_(()=>deleteRows_('완료영수증',[{id:'__watermark__',_row:1}])),e=>e.appCode==='VALIDATION');
 assert.throws(()=>locked_(()=>deleteRows_('사업장계정',[admin])),e=>e.appCode==='VALIDATION');
 const session=read_('세션')[0];sh.setFrozenRows(session._row);
 try{assert.throws(()=>locked_(()=>deleteRows_('세션',[session])),e=>e.appCode==='VALIDATION');}finally{sh.setFrozenRows(1);}
 assert.throws(()=>locked_(()=>deleteRows_('세션',[{id:'not-existing',_row:2}])),e=>e.appCode==='VALIDATION');
 assert.throws(()=>locked_(()=>deleteRows_('세션',[session,session])),e=>e.appCode==='VALIDATION');assert.ok(rowById_('세션',session.id));
})()`));
run('7-day receipts cleanup preserves watermark/recent/unprovable and blocks replay',()=>eval_(`(()=>{
 const q={action:'save',entity:'menus',requestId:rid(),author:'보관검증',data:{name:'7일 영수증',weightBasis:'배식'}};
 const saved=mutate_(admin,q),id=receiptId_(admin.id,q.requestId),old=rowById_('완료영수증',id),mark=watermark_();old.updatedAt=new Date(Date.now()-8*86400000).toISOString();
 const orphan={id:'orphan-receipt',updatedAt:old.updatedAt,actorId:'none',requestId:'orphan'};commit_([{sheet:'완료영수증',value:old},{sheet:'완료영수증',value:orphan}]);
 const result=cleanupReceipts();assert.ok(result.deleted>=1);assert.equal(rowById_('완료영수증',id),null);assert.equal(watermark_(),mark);assert.ok(rowById_('완료영수증',orphan.id));assert.ok(read_('완료영수증').some(r=>r.resultJson));
 const count=read_('메뉴').length;assert.throws(()=>mutate_(admin,q),e=>e.appCode==='REQUEST_EXPIRED');assert.equal(read_('메뉴').length,count);assert.equal(detail_(admin,'menus',saved.id).name,'7일 영수증');
})()`));
run('MEASURE cleanup protects fresh/nonmatching/business-owning accounts and removes sessions',()=>eval_(`(()=>{
 const oldTime=new Date(Date.now()-2*86400000).toISOString(),make=(n,extra={})=>{const id='MEASURE_'+String(n).padStart(32,'0');return {id,ownerSite:id,role:'site',siteName:'[임시] 로그인 성능 측정',updatedAt:oldTime,active:true,deleted:false,version:1,...extra};};
 const stale=make(1),fresh=make(2,{updatedAt:now_()}),used=make(3),ordinary=make(4,{siteName:'일반 사업장'});
 commit_([stale,fresh,used,ordinary].map(value=>({sheet:'사업장계정',value})));commit_([{sheet:'세션',value:{id:'stale-session',accountId:stale.id,expiresAt:'2099-01-01T00:00:00.000Z',revoked:false}},{sheet:'메뉴',value:{...common,id:'measure-owned-menu',ownerSite:used.id,updatedAt:stamp_()}}]);
 const result=cleanupMeasureAccounts();assert.equal(result.deletedAccounts,1);assert.equal(result.protectedWithData,1);assert.equal(rowById_('사업장계정',stale.id),null);assert.equal(rowById_('세션','stale-session'),null);
 for(const keep of [fresh,used,ordinary])assert.ok(rowById_('사업장계정',keep.id));assert.ok(rowById_('사업장계정','admin'));
})()`));

run('deleteRows reads ID column once, uses no TextFinder, adds last nonfrozen row',()=>{
 const original=store.get('세션'),isolated=new Sheet('세션');store.set('세션',isolated);
 try{
  isolated.rows=[eval_("HEADERS['세션']"),['one','','',1,'','2000',true],['two','','',1,'','2000',true]];isolated.frozen=1;
  let idReads=0,inserts=0;const get=isolated.getRange.bind(isolated),insert=isolated.insertRowsAfter.bind(isolated);
  isolated.getRange=(r,c,n,m)=>{const range=get(r,c,n,m);if(c===1&&m===1){const read=range.getValues;range.getValues=()=>{idReads++;return read();};}range.createTextFinder=()=>{throw Error('TextFinder forbidden');};return range;};
  isolated.insertRowsAfter=(r,n)=>{inserts++;return insert(r,n);};
  eval_("locked_(()=>deleteRows_('세션',[{id:'one',_row:999},{id:'two',_row:2}]))");assert.equal(idReads,1);assert.equal(inserts,1);assert.equal(isolated.rows.length,2);assert.equal(isolated.rows[1][0],'');
 }finally{store.set('세션',original);}
});
run('new requestId validates time and skips audit only within retention; legacy still queries',()=>eval_(`(()=>{
 const original=completedRequest_;let calls=0;completedRequest_=function(...args){calls++;return original(...args);};
 try{
  const request={action:'save',entity:'menus',requestId:'r'+Date.now()+'-'+uid_(),author:'형식검증',data:{name:'new id',weightBasis:'배식'}};
  const first=mutate_(admin,request);assert.equal(calls,0);assert.equal(mutate_(admin,request).id,first.id);assert.equal(calls,0);
  mutate_(admin,{...request,requestId:uid_()});assert.equal(calls,1);
  mutate_(admin,{...request,requestId:'r'+(Date.now()-8*86400000)+'-'+uid_()});assert.equal(calls,2);
  assert.throws(()=>mutate_(admin,{...request,requestId:'r'+(Date.now()+86400000)+'-'+uid_()}),e=>e.appCode==='VALIDATION');assert.equal(calls,2);
  const now=Date.now();assert.equal(recentRequestId_('r'+(now-7*86400000)+'-'+uid_(),now),false);assert.equal(recentRequestId_('r'+(now-7*86400000+1)+'-'+uid_(),now),true);
  assert.equal(recentRequestId_('r'+now+'-not-a-uuid',now),false);
 }finally{completedRequest_=original;}
})()`));
run('receipt scan limit and cursor advance past protected rows to later eligible rows',()=>eval_(`(()=>{
 const sh=db_().getSheetByName('완료영수증'),original=sh.rows.map(r=>r.slice()),oldCursor=props_().getProperty('RECEIPT_CLEANUP_CURSOR');
 try{
  sh.rows=[HEADERS['완료영수증'].slice()];props_().deleteProperty('RECEIPT_CLEANUP_CURSOR');
  const requestId=uid_(),rows=[];for(let i=0;i<105;i++)rows.push({sheet:'완료영수증',value:{id:'a-scan-'+String(i).padStart(3,'0'),updatedAt:'2000-01-01T00:00:00.000Z'}});
  rows.push({sheet:'완료영수증',value:{id:'z-eligible',updatedAt:'2000-01-01T00:00:00.000Z',actorId:admin.id,requestId}});
  rows.push({sheet:'변경이력',value:{id:uid_(),actorId:admin.id,requestId,operation:'request-completed'}});commit_(rows);
  const first=cleanupReceipts();assert.equal(first.inspected,100);assert.equal(first.deleted,0);assert.equal(first.stopReason,'scan-limit');assert.ok(props_().getProperty('RECEIPT_CLEANUP_CURSOR'));
  const second=cleanupReceipts();assert.equal(second.inspected,6);assert.equal(second.deleted,1);assert.equal(props_().getProperty('RECEIPT_CLEANUP_CURSOR'),null);assert.equal(rowById_('완료영수증','z-eligible'),null);assert.ok(second.lockHeldMs>=0&&second.lockWaitMs>=0);
 }finally{sh.rows=original;if(oldCursor)props_().setProperty('RECEIPT_CLEANUP_CURSOR',oldCursor);else props_().deleteProperty('RECEIPT_CLEANUP_CURSOR');}
})()`));
run('receipt four-minute budget stops checks and persists last inspected key',()=>eval_(`(()=>{
 const sh=db_().getSheetByName('완료영수증'),original=sh.rows.map(r=>r.slice()),realNow=Date.now,originalCheck=completedRequest_;let clock=realNow();
 try{
  sh.rows=[HEADERS['완료영수증'].slice()];props_().deleteProperty('RECEIPT_CLEANUP_CURSOR');
  commit_([1,2,3].map(n=>({sheet:'완료영수증',value:{id:'time-'+n,actorId:admin.id,requestId:uid_(),updatedAt:'2000-01-01T00:00:00.000Z'}})));
  Date.now=()=>clock;completedRequest_=()=>{clock+=240000;return false;};const result=cleanupReceipts();
  assert.equal(result.inspected,1);assert.equal(result.stopReason,'time-budget');assert.equal(result.lockHeldMs,240000);assert.ok(props_().getProperty('RECEIPT_CLEANUP_CURSOR').endsWith('time-1'));
 }finally{Date.now=realNow;completedRequest_=originalCheck;sh.rows=original;props_().deleteProperty('RECEIPT_CLEANUP_CURSOR');}
})()`));
run('cleanup account/session deletion batches stay at 100 and expose lock timing',()=>eval_(`(()=>{
 const id='MEASURE_'+ '9'.repeat(32),account={id,ownerSite:id,role:'site',siteName:'[임시] 로그인 성능 측정',updatedAt:'2000-01-01T00:00:00.000Z'};
 commit_([{sheet:'사업장계정',value:account},...Array.from({length:105},(_,n)=>({sheet:'세션',value:{id:'measure-batch-'+n,accountId:id,expiresAt:'2099-01-01T00:00:00.000Z'}}))]);
 const first=cleanupMeasureAccounts();assert.equal(first.deletedSessions,100);assert.equal(first.deletedAccounts,0);assert.ok(rowById_('사업장계정',id));assert.ok(first.lockHeldMs>=0);
 const second=cleanupMeasureAccounts();assert.equal(second.deletedSessions,5);assert.equal(second.deletedAccounts,1);assert.equal(rowById_('사업장계정',id),null);
 const sessions=cleanupSessions();assert.ok(sessions.lockHeldMs>=0&&sessions.lockWaitMs>=0);
})()`));

run('MEASURE cleanup caps combined account plus session deletions at 100',()=>eval_(`(()=>{
 const ids=['6','7','8'].map(c=>'MEASURE_'+c.repeat(32));
 commit_(ids.map(id=>({sheet:'사업장계정',value:{id,ownerSite:id,role:'site',siteName:'[임시] 로그인 성능 측정',updatedAt:'2000-01-01T00:00:00.000Z'}})));
 commit_(Array.from({length:98},(_,i)=>({sheet:'세션',value:{id:'combined-'+i,accountId:ids[0]}})));
 const first=cleanupMeasureAccounts();assert.equal(first.deletedSessions+first.deletedAccounts,100);assert.equal(first.remainingEligible,1);assert.equal(cleanupMeasureAccounts().deletedAccounts,1);
})()`));
run('cleanup failure logs lock duration and does not advance receipt cursor',()=>eval_(`(()=>{
 const originalDelete=deleteRows_,originalLog=console.log,oldCursor=props_().getProperty('RECEIPT_CLEANUP_CURSOR');const logs=[];
 try{
  deleteRows_=()=>{throw new Error('simulated batch failure');};console.log=s=>logs.push(JSON.parse(s));
  assert.throws(()=>cleanupReceipts());assert.equal(props_().getProperty('RECEIPT_CLEANUP_CURSOR'),oldCursor);
  const log=logs[logs.length-1];assert.equal(log.ok,false);assert.equal(log.operation,'cleanupReceipts');assert.ok(log.lockHeldMs>=0&&log.lockWaitMs>=0);
 }finally{deleteRows_=originalDelete;console.log=originalLog;}
})()`));

// ======================= v1.4 additions =======================
const post=(token,q)=>JSON.parse(context.doPost({postData:{contents:JSON.stringify({...q,token})}}));
const ok_=r=>{assert.equal(r.ok,true,JSON.stringify(r.error||r));return r.data;};
const err_=(r,code)=>{assert.equal(r.ok,false,'expected failure '+code);assert.equal(r.error.code,code,JSON.stringify(r.error));return r.error;};
const rnd=n=>crypto.randomBytes(n);
const mk={jpg:n=>Buffer.concat([Buffer.from([0xFF,0xD8,0xFF,0xE0]),rnd(n)]),png:n=>Buffer.concat([Buffer.from([0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A]),rnd(n)]),webp:n=>Buffer.concat([Buffer.from('RIFF'),rnd(4),Buffer.from('WEBP'),rnd(n)])};
const newRid=()=>'r'+Date.now()+'-'+crypto.randomUUID();
const realFiles=()=>[...driveFiles.entries()].filter(([,f])=>f.mime!=='application/vnd.google-apps.folder');
const photoRows=()=>store.get('사진').rows.slice(1);
const snapshotAll=()=>JSON.stringify([...store.values()].map(s=>s.rows));
let MID,MENU_ID,COMMON_ID,tokA,tokB,tokAdmin;
const upReq=(o={})=>({action:'photoUpload',requestId:newRid(),author:'테스터',kind:'MEASURED',measurementId:MID,caption:'시연',takenAt:'2026-11-30',data:mk.jpg(5000).toString('base64'),thumb:mk.jpg(800).toString('base64'),...o});

run('v1.4 manifest: 3 scopes (no broad drive), Drive v3 + Sheets v4',()=>{
 const m=JSON.parse(fs.readFileSync(__dirname+'/appsscript.json','utf8'));
 assert.deepEqual([...m.oauthScopes].sort(),['https://www.googleapis.com/auth/drive.file','https://www.googleapis.com/auth/script.external_request','https://www.googleapis.com/auth/spreadsheets']);
 assert.ok(!m.oauthScopes.includes('https://www.googleapis.com/auth/drive'));
 assert.ok(m.dependencies.enabledAdvancedServices.some(s=>s.userSymbol==='Drive'&&s.version==='v3'));
 assert.ok(/drive\.file|drive/.test(fs.readFileSync(__dirname+'/Code.gs','utf8')));
});
run('setup created private photo folder once; no Drive call outside setup under lock',()=>{
 assert.ok(props.get('PHOTO_FOLDER_ID'));const folders=[...driveFiles.values()].filter(f=>f.mime==='application/vnd.google-apps.folder');assert.equal(folders.length,1);
 eval_('setup()');assert.equal([...driveFiles.values()].filter(f=>f.mime==='application/vnd.google-apps.folder').length,1);
 assert.equal(store.size,10);
});
run('accountUnlock: locked account recovers, sessions kept, audit rows, site denied',()=>{
 eval_("var tokAdmin0=adminLogin.token");tokAdmin=context.tokAdmin0;
 // lock B again with 5 wrong passwords (it may already be locked from earlier tests)
 try{eval_("for(let i=0;i<5;i++){try{login_({siteId:'B',password:'x-wrong-password'});}catch(e){}}");}catch(_){}
 assert.throws(()=>eval_("login_({siteId:'B',password:'Demo-site-password!'})"),e=>e.appCode==='LOCKED');
 const histBefore=store.get('변경이력').rows.length;
 tokA=eval_("login_({siteId:'A',password:'Demo-site-password!'}).token");
 err_(post(tokA,{action:'accountUnlock',requestId:newRid(),author:'A',id:'B'}),'FORBIDDEN');
 const out=ok_(post(tokAdmin,{action:'accountUnlock',requestId:newRid(),author:'관리자',id:'B'}));assert.equal(out.lockedUntil,null);assert.equal(out.passwordHash,undefined);
 tokB=eval_("login_({siteId:'B',password:'Demo-site-password!'}).token");
 const ops=store.get('변경이력').rows.map(r=>r[9]);assert.ok(ops.includes('unlock'));
 const bAcc=eval_("find_('사업장계정','B',false)");assert.equal(bAcc.failures,0);
 // authVersion untouched: a session obtained before unlock still works
 ok_(post(tokB,{action:'me'}));
 // lock event audited
 const before=ops.filter(o=>o==='locked').length;
 eval_("for(let i=0;i<5;i++){try{login_({siteId:'B',password:'x-wrong-password'});}catch(e){}}");
 assert.equal(store.get('변경이력').rows.map(r=>r[9]).filter(o=>o==='locked').length,before+1);
 ok_(post(tokAdmin,{action:'accountUnlock',requestId:newRid(),author:'관리자',id:'B'}));
 tokB=eval_("login_({siteId:'B',password:'Demo-site-password!'}).token");
 assert.ok(store.get('변경이력').rows.length>histBefore);
 assert.ok(!JSON.stringify(store.get('변경이력').rows).includes('Demo-site-password!'));
});

// ---------- photo: happy path, lock-outside, atomic rows ----------
run('photo upload: Drive I/O only OUTSIDE ScriptLock; one lock, one batch (row+audit+receipt)',()=>{
 MID=eval_("measure.id");MENU_ID=eval_("menu.id");COMMON_ID=eval_("common.id");
 const files0=realFiles().length,locks0=lockCalls,calls0=driveCalls.length,hist0=store.get('변경이력').rows.length,rec0=store.get('완료영수증').rows.length,wm0=eval_("watermark_()");
 const req=upReq();const out=ok_(post(tokA,req));
 assert.equal(out.kind,'MEASURED');assert.equal(out.fileId,undefined);assert.equal(out.thumbFileId,undefined);assert.equal(out.ownerSite,'A');
 assert.equal(realFiles().length,files0+2);assert.equal(lockCalls-locks0,1,'exactly one ScriptLock acquisition');
 const mine=driveCalls.slice(calls0);assert.ok(mine.filter(c=>c.op==='create').length===2);
 assert.ok(mine.every(c=>c.lock===0),'every Drive call happens at lockDepth 0: '+JSON.stringify(mine));
 const row=photoRows().find(r=>r[0]===out.id);assert.ok(row[HEADERS_IDX('사진','fileId')].startsWith('file-'));
 assert.equal(store.get('변경이력').rows.length-hist0,2);assert.equal(store.get('완료영수증').rows.length-rec0,1);
 assert.ok(eval_("watermark_()")>wm0);
 context.__photo1=out;
});
function HEADERS_IDX(sheet,col){return eval_(`HEADERS['${sheet}'].indexOf('${col}')`);}

run('photo upload: idempotent retry returns same photo, creates no new files',()=>{
 const req=upReq();const first=ok_(post(tokA,req));const files0=realFiles().length,calls0=driveCalls.length;
 const second=ok_(post(tokA,req));assert.equal(second.id,first.id);assert.equal(realFiles().length,files0);assert.equal(driveCalls.length,calls0,'replay must not touch Drive');
 const changed=err_(post(tokA,{...req,caption:'다른 내용'}),'REQUEST_REUSED');assert.equal(driveCalls.length,calls0);
 // limit 2 per measurement reached now (photo1 + this one) -> third refused BEFORE any Drive call
 err_(post(tokA,upReq()),'VALIDATION');assert.equal(driveCalls.length,calls0);
 context.__photo2=first;
});
run('photo rollback: Sheets commit failure removes both Drive files, rows/audit unchanged',()=>{
 // free one slot first
 const p=context.__photo2;ok_(post(tokA,{action:'photoDelete',requestId:newRid(),author:'A',id:p.id,expectedVersion:p.version}));
 const files0=realFiles().length,snap=snapshotAll(),removes0=driveCalls.filter(c=>c.op==='remove').length;
 forceBatchFailure=true;try{err_(post(tokA,upReq()),'SERVER_ERROR');}finally{forceBatchFailure=false;}
 assert.equal(realFiles().length,files0,'both new files removed');assert.equal(snapshotAll(),snap);
 const rem=driveCalls.filter(c=>c.op==='remove').slice(removes0);assert.equal(rem.length,2);assert.ok(rem.every(c=>c.lock===0),'rollback deletes run outside the lock');
});
run('photo rollback: second Drive create fails -> first file removed, nothing committed',()=>{
 const files0=realFiles().length,snap=snapshotAll();driveCreateFailAt=driveCreateCount+2;
 try{err_(post(tokA,upReq()),'SERVER_ERROR');}finally{driveCreateFailAt=0;}
 assert.equal(realFiles().length,files0);assert.equal(snapshotAll(),snap);
});
run('photo ambiguous failure: batch applied but call threw -> files KEPT, stored result returned',()=>{
 const files0=realFiles().length,rows0=photoRows().length;
 const req=upReq();failAfterApply=true;let out;try{out=ok_(post(tokA,req));}finally{failAfterApply=false;}
 assert.equal(realFiles().length,files0+2,'live files must not be deleted');assert.equal(photoRows().length,rows0+1);
 const again=ok_(post(tokA,req));assert.equal(again.id,out.id);assert.equal(realFiles().length,files0+2);
 context.__photo3=out;
});
run('photo ScriptLock BUSY: files removed, same requestId succeeds afterwards',()=>{
 const p=context.__photo3;ok_(post(tokA,{action:'photoDelete',requestId:newRid(),author:'A',id:p.id,expectedVersion:p.version}));
 const files0=realFiles().length,req=upReq();lockBusy=true;try{err_(post(tokA,req),'BUSY');}finally{lockBusy=false;}
 assert.equal(realFiles().length,files0);const out=ok_(post(tokA,req));assert.equal(realFiles().length,files0+2);context.__photo4=out;
});
run('photo limit race: limit reached while files were being created -> rechecked under lock, files removed',()=>{
 const live=photoRows().filter(r=>r[HEADERS_IDX('사진','measurementId')]===MID&&r[4]===false).length;assert.equal(live,2,'setup: one slot used by photo1, one by photo4');
 const p=context.__photo4;ok_(post(tokA,{action:'photoDelete',requestId:newRid(),author:'A',id:p.id,expectedVersion:p.version})); // free one slot
 const files0=realFiles().length;
 driveHook=()=>{driveHook=null; // another process writes straight to the sheet (bypasses commit_, so it cannot drop THIS request's read cache)
  const sh=store.get('사진'),row={id:'race-photo',ownerSite:'A',version:1,updatedAt:'2099-01-01T00:00:00.000Z',deleted:false,menuId:MENU_ID,measurementId:MID,kind:'MEASURED',fileId:'ghost-file',thumbFileId:'ghost-thumb',caption:'',takenAt:'',deletedAt:'',author:'x'};
  context.Sheets.Spreadsheets.batchUpdate({requests:[{appendCells:{sheetId:sh.getSheetId(),rows:[eval_('cells_')('사진',row).values?eval_('cells_')('사진',row):null],fields:'userEnteredValue'}}]},'mock-sheet');};
 try{err_(post(tokA,upReq()),'VALIDATION');}finally{driveHook=null;}
 assert.equal(realFiles().length,files0,'files created outside the lock are removed after the in-lock recheck refuses');
 // clean the injected row so later tests are unaffected
 eval_("(()=>{const r=find_('사진','race-photo',true);commit_([{sheet:'사진',value:{...r,deleted:true,deletedAt:stamp_(),version:r.version+1,updatedAt:stamp_()}}]);})()");
});
run('photo validation: magic bytes, base64, sizes; nothing reaches Drive',()=>{
 const calls0=driveCalls.length;
 const bad=[
  {data:Buffer.from('plain text not an image').toString('base64')},
  {data:Buffer.concat([Buffer.from('GIF89a'),rnd(100)]).toString('base64')},
  {thumb:Buffer.from('<svg></svg>').toString('base64')},
  {data:'***not-base64***'},{data:mk.jpg(300000).toString('base64')},{thumb:mk.png(40001).toString('base64')},{data:''},{kind:'WRONG'},{takenAt:'2026-13-45'},{caption:'가'.repeat(201)},
 ];
 bad.forEach(o=>err_(post(tokA,upReq(o)),'VALIDATION'));assert.equal(driveCalls.length,calls0);
 // allowed formats pass pre-validation (jpeg/png/webp) - verified through magic-byte sniffing
 assert.deepEqual(['image/jpeg','image/png','image/webp'],[mk.jpg(10),mk.png(10),mk.webp(10)].map(b=>eval_("sniff_")(Array.from(b))));
 // body limits: non-photo action over 250,000 chars refused; photo path allows the larger body
 err_(post(tokA,{action:'sync',entity:'menus',pad:'x'.repeat(260000)}),'VALIDATION');
 err_(post(tokA,{action:'photoUpload',requestId:newRid(),pad:'x'.repeat(600000)}),'VALIDATION');
});
run('photo permissions: cross-site, STANDARD admin-only/common-only/limit 3, forged save blocked',()=>{
 const calls0=driveCalls.length;
 err_(post(tokB,upReq()),'FORBIDDEN');                                         // B -> A's measurement
 err_(post(tokA,upReq({kind:'STANDARD',menuId:COMMON_ID})),'FORBIDDEN');       // site cannot write STANDARD
 err_(post(tokAdmin,upReq({kind:'STANDARD',menuId:MENU_ID})),'VALIDATION');    // local menu
 assert.equal(driveCalls.length,calls0);
 const ids=[];for(let i=0;i<3;i++)ids.push(ok_(post(tokAdmin,upReq({kind:'STANDARD',menuId:COMMON_ID,measurementId:undefined,data:mk.png(3000).toString('base64'),thumb:mk.png(500).toString('base64')}))).id);
 err_(post(tokAdmin,upReq({kind:'STANDARD',menuId:COMMON_ID,measurementId:undefined})),'VALIDATION');
 err_(post(tokA,{action:'save',requestId:newRid(),author:'A',entity:'photos',data:{caption:'위조',fileId:'x'}}),'VALIDATION');
 context.__std=ids;
});
run('photo read: STANDARD visible to all, MEASURED private; sync strips file IDs; photoGet round trip',()=>{
 const std=context.__std[0],mine=ok_(post(tokA,{action:'photoList',menuId:MENU_ID}));assert.ok(mine.length>=1);assert.ok(mine.every(p=>p.fileId===undefined&&p.thumbFileId===undefined));
 const got=ok_(post(tokB,{action:'photoGet',id:std,variant:'thumb'}));assert.equal(got.mime,'image/png');
 const stored=[...driveFiles.values()].find(f=>f.mime==='image/png'&&f.name.startsWith('thumb-'));assert.ok(Buffer.from(got.dataBase64,'base64').length>0);
 const measuredId=photoRows().find(r=>r[HEADERS_IDX('사진','kind')]==='MEASURED'&&r[4]===false)[0];
 err_(post(tokB,{action:'photoGet',id:measuredId}),'FORBIDDEN');ok_(post(tokA,{action:'photoGet',id:measuredId,variant:'original'}));
 const syncB=ok_(post(tokB,{action:'sync',entity:'photos'})),syncA=ok_(post(tokA,{action:'sync',entity:'photos'}));
 assert.ok(syncB.items.every(p=>p.kind==='STANDARD'));assert.ok(syncA.items.some(p=>p.kind==='MEASURED'));
 assert.ok(!JSON.stringify([syncA,syncB]).includes('file-'),'file IDs never leave the server');
 const det=ok_(post(tokB,{action:'detail',entity:'menus',id:COMMON_ID}));assert.equal(det.photos.length,3);
 err_(post(tokB,{action:'photoGet',id:std,variant:'huge'}),'VALIDATION');
});
run('photo delete/restore: owner only, STANDARD admin only, hidden when deleted, tombstone synced',()=>{
 const std=context.__std[1],measured=photoRows().filter(r=>r[HEADERS_IDX('사진','kind')]==='MEASURED'&&r[4]===false)[0][0];
 const cur=id=>eval_(`find_('사진','${id}',true)`);
 err_(post(tokA,{action:'photoDelete',requestId:newRid(),author:'A',id:std,expectedVersion:cur(std).version}),'FORBIDDEN');
 err_(post(tokB,{action:'photoDelete',requestId:newRid(),author:'B',id:measured,expectedVersion:cur(measured).version}),'FORBIDDEN');
 err_(post(tokA,{action:'photoDelete',requestId:newRid(),author:'A',id:measured,expectedVersion:999}),'CONFLICT');
 const since=eval_("watermark_()");
 const del=ok_(post(tokA,{action:'photoDelete',requestId:newRid(),author:'A',id:measured,expectedVersion:cur(measured).version}));assert.equal(del.deleted,true);
 err_(post(tokA,{action:'photoGet',id:measured}),'NOT_FOUND');ok_(post(tokAdmin,{action:'photoGet',id:measured}));
 assert.ok(ok_(post(tokA,{action:'sync',entity:'photos',since})).items.some(p=>p.id===measured&&p.deleted===true));
 const res=ok_(post(tokA,{action:'photoRestore',requestId:newRid(),author:'A',id:measured,expectedVersion:del.version}));assert.equal(res.deleted,false);
});
run('photo cascade: deleting a measurement soft-deletes its photos; restore brings back only those',()=>{
 const mid=eval_("measure.id");const livePhotos=()=>photoRows().filter(r=>r[HEADERS_IDX('사진','measurementId')]===mid&&r[4]===false).map(r=>r[0]);
 const before=livePhotos();assert.ok(before.length>=1);
 // one photo deleted earlier by the user must stay deleted after restore
 const early=before[0];ok_(post(tokA,{action:'photoDelete',requestId:newRid(),author:'A',id:early,expectedVersion:eval_(`find_('사진','${early}',true)`).version}));
 const others=livePhotos();
 const m=eval_("find_('실측기록',measure.id,false)");
 const del=ok_(post(tokAdmin,{action:'delete',requestId:newRid(),author:'관리자',entity:'measurements',id:mid,expectedVersion:m.version}));
 assert.equal(livePhotos().length,0);
 ok_(post(tokAdmin,{action:'restore',requestId:newRid(),author:'관리자',entity:'measurements',id:mid,expectedVersion:del.version}));
 assert.deepEqual(livePhotos().sort(),others.sort());assert.ok(!livePhotos().includes(early));
});
run('cleanupPhotos: claim under short lock, Drive deletes outside lock, orphans swept after grace only',()=>{
 const target=photoRows().filter(r=>r[HEADERS_IDX('사진','kind')]==='STANDARD'&&r[4]===false)[2][0];
 const cur=eval_(`find_('사진','${target}',true)`);
 const del=ok_(post(tokAdmin,{action:'photoDelete',requestId:newRid(),author:'관리자',id:target,expectedVersion:cur.version}));
 // not yet old: nothing purged
 assert.equal(eval_('cleanupPhotos()').purgedRows,0);
 // age it past retention
 eval_(`(()=>{const r=find_('사진','${target}',true);commit_([{sheet:'사진',value:{...r,deletedAt:'2000-01-01T00:00:00.000Z'}}]);})()`);
 const oldIds=[cur.fileId,cur.thumbFileId];assert.ok(oldIds.every(id=>driveFiles.has(id)));
 // an unreferenced OLD file (orphan) and an unreferenced FRESH file (in-flight upload)
 driveFiles.set('orphan-old',{name:'o.jpg',mime:'image/jpeg',bytes:[0xFF,0xD8,0xFF],parents:[props.get('PHOTO_FOLDER_ID')],createdTime:'2000-01-01T00:00:00.000Z'});
 driveFiles.set('inflight-new',{name:'n.jpg',mime:'image/jpeg',bytes:[0xFF,0xD8,0xFF],parents:[props.get('PHOTO_FOLDER_ID')],createdTime:new Date().toISOString()});
 const calls0=driveCalls.length,locks0=lockCalls;const res=eval_('cleanupPhotos()');
 assert.equal(res.purgedRows,1);assert.ok(oldIds.every(id=>!driveFiles.has(id)));assert.ok(!driveFiles.has('orphan-old'));assert.ok(driveFiles.has('inflight-new'),'fresh unreferenced file must survive the grace period');
 assert.equal(lockCalls-locks0,1,'one short lock for the claim only');
 assert.ok(driveCalls.slice(calls0).every(c=>c.lock===0),'cleanup Drive I/O runs outside the lock');
 const row=eval_(`find_('사진','${target}',true)`);assert.equal(row.fileId,null);
 err_(post(tokAdmin,{action:'photoRestore',requestId:newRid(),author:'관리자',id:target,expectedVersion:row.version}),'VALIDATION');
 driveFiles.delete('inflight-new');
 // remove failure leaves claimed files unreferenced -> next run's orphan sweep removes them
 const cur2=photoRows().filter(r=>r[HEADERS_IDX('사진','kind')]==='STANDARD'&&r[4]===false)[0][0],c2=eval_(`find_('사진','${cur2}',true)`);
 ok_(post(tokAdmin,{action:'photoDelete',requestId:newRid(),author:'관리자',id:cur2,expectedVersion:c2.version}));
 eval_(`(()=>{const r=find_('사진','${cur2}',true);commit_([{sheet:'사진',value:{...r,deletedAt:'2000-01-01T00:00:00.000Z'}}]);})()`);
 driveRemoveFail=true;try{eval_('cleanupPhotos()');}finally{driveRemoveFail=false;}
 assert.ok(driveFiles.has(c2.fileId));
 driveFiles.get(c2.fileId).createdTime='2000-01-01T00:00:00.000Z';driveFiles.get(c2.thumbFileId).createdTime='2000-01-01T00:00:00.000Z';
 eval_('cleanupPhotos()');assert.ok(!driveFiles.has(c2.fileId)&&!driveFiles.has(c2.thumbFileId));
});
run('photoSelfTest: Drive create/read/remove round trip leaves no file behind',()=>{
 const files0=realFiles().length;const r=eval_('photoSelfTest()');assert.equal(r.ok,true);assert.equal(realFiles().length,files0);
});

// ---------- recipes: site add/delete/restore ----------
run('recipe delete by owning site: reason + version required, cascade ingredients, audit has reason, others unaffected',()=>{
 const type=eval_("find_('레시피유형',type.id,false)"),bMenu=eval_("bMenu");
 const created=ok_(post(tokB,{action:'save',requestId:newRid(),author:'B',entity:'recipes',data:{menuId:bMenu.id,name:'B 레시피',typeId:type.id,baseServings:100,mainIngredientId:'bm'},ingredients:[{id:'bm',name:'주재료',quantity:10,unit:'kg',required:true},{name:'소금',quantity:1,unit:'kg',required:true}]}));
 err_(post(tokA,{action:'delete',requestId:newRid(),author:'A',entity:'recipes',id:created.id,expectedVersion:created.version,deleteReason:'x'}),'FORBIDDEN');
 err_(post(tokB,{action:'delete',requestId:newRid(),author:'B',entity:'recipes',id:created.id,expectedVersion:created.version}),'VALIDATION');
 err_(post(tokB,{action:'delete',requestId:newRid(),author:'B',entity:'recipes',id:created.id,expectedVersion:created.version,deleteReason:'가'.repeat(201)}),'VALIDATION');
 err_(post(tokB,{action:'delete',requestId:newRid(),author:'B',entity:'recipes',id:created.id,expectedVersion:999,deleteReason:'x'}),'CONFLICT');
 const del=ok_(post(tokB,{action:'delete',requestId:newRid(),author:'B',entity:'recipes',id:created.id,expectedVersion:created.version,deleteReason:'레시피 변경으로 폐기'}));assert.equal(del.deleted,true);
 assert.equal(eval_(`read_('레시피재료').filter(i=>i.recipeId==='${created.id}'&&!i.deleted).length`),0);
 assert.ok(!ok_(post(tokB,{action:'detail',entity:'menus',id:bMenu.id})).recipes.some(r=>r.id===created.id),'menu stays, link disappears');
 assert.equal(ok_(post(tokB,{action:'detail',entity:'menus',id:bMenu.id})).id,bMenu.id);
 const audit=store.get('변경이력').rows.filter(r=>r[7]==='recipes'&&r[8]===created.id&&r[9]==='delete').pop();assert.ok(audit&&audit[11].includes('레시피 변경으로 폐기'));assert.ok(!audit.join('|').includes(tokB));
 const res=ok_(post(tokB,{action:'restore',requestId:newRid(),author:'B',entity:'recipes',id:created.id,expectedVersion:del.version}));assert.equal(res.deleted,false);
 assert.equal(ok_(post(tokB,{action:'detail',entity:'recipes',id:created.id})).ingredients.length,2);
 // restore window: site cannot restore after 30 days, admin can
 const del2=ok_(post(tokB,{action:'delete',requestId:newRid(),author:'B',entity:'recipes',id:created.id,expectedVersion:res.version,deleteReason:'재삭제'}));
 eval_(`(()=>{const r=find_('레시피','${created.id}',true);commit_([{sheet:'레시피',value:{...r,updatedAt:new Date(Date.now()-40*86400000).toISOString()}}]);})()`);
 const old=eval_(`find_('레시피','${created.id}',true)`);
 err_(post(tokB,{action:'restore',requestId:newRid(),author:'B',entity:'recipes',id:created.id,expectedVersion:old.version}),'VALIDATION');
 ok_(post(tokAdmin,{action:'restore',requestId:newRid(),author:'관리자',entity:'recipes',id:created.id,expectedVersion:old.version}));
});
run('common recipe: site cannot delete it; deleting it does not touch site copies; types stay admin-only',()=>{
 const type=eval_("type"),common=eval_("common");
 const cr=ok_(post(tokAdmin,{action:'save',requestId:newRid(),author:'관리자',entity:'recipes',data:{menuId:common.id,name:'공통 레시피',typeId:type.id,baseServings:50,mainIngredientId:'cm'},ingredients:[{id:'cm',name:'주재료',quantity:5,unit:'kg',required:true},{name:'물',quantity:2,unit:'L',required:true}]}));
 err_(post(tokA,{action:'delete',requestId:newRid(),author:'A',entity:'recipes',id:cr.id,expectedVersion:cr.version,deleteReason:'x'}),'FORBIDDEN');
 const copy=ok_(post(tokA,{action:'copyRecipe',requestId:newRid(),author:'A',id:cr.id}));assert.equal(copy.ownerSite,'A');assert.equal(copy.menuId,common.id);
 ok_(post(tokAdmin,{action:'delete',requestId:newRid(),author:'관리자',entity:'recipes',id:cr.id,expectedVersion:cr.version,deleteReason:'공통 폐기'}));
 const kept=ok_(post(tokA,{action:'detail',entity:'recipes',id:copy.id}));assert.equal(kept.deleted,false);assert.equal(kept.ingredients.length,2);
 err_(post(tokA,{action:'save',requestId:newRid(),author:'A',entity:'types',data:{name:'새 유형',sortOrder:1}}),'FORBIDDEN');
 err_(post(tokA,{action:'delete',requestId:newRid(),author:'A',entity:'types',id:type.id,expectedVersion:type.version,deleteReason:'x'}),'FORBIDDEN');
 const t2=ok_(post(tokAdmin,{action:'save',requestId:newRid(),author:'관리자',entity:'types',data:{name:'사용중 유형',sortOrder:9}}));
 ok_(post(tokAdmin,{action:'save',requestId:newRid(),author:'관리자',entity:'recipes',data:{menuId:common.id,name:'유형 사용',typeId:t2.id,baseServings:10,mainIngredientId:'u'},ingredients:[{id:'u',name:'x',quantity:1,unit:'kg',required:true}]}));
 err_(post(tokAdmin,{action:'delete',requestId:newRid(),author:'관리자',entity:'types',id:t2.id,expectedVersion:t2.version}),'VALIDATION');
});
run('copyRecipe / recipe link: never attach to another site\'s private menu',()=>{
 const bMenu=eval_("bMenu"),type=eval_("type"),aMenu=eval_("menu");
 // A saves a recipe pointing at B's private menu -> refused by the shared validator
 err_(post(tokA,{action:'save',requestId:newRid(),author:'A',entity:'recipes',data:{menuId:bMenu.id,name:'침범',typeId:type.id,baseServings:10,mainIngredientId:'z'},ingredients:[{id:'z',name:'x',quantity:1,unit:'kg',required:true}]}),'VALIDATION');
 // copying B's recipe (bound to B's private menu) without choosing an own/common menu -> FORBIDDEN, with an explicit menu -> ok
 const br=eval_("read_('레시피').find(r=>r.ownerSite==='B'&&!r.deleted)");
 err_(post(tokA,{action:'copyRecipe',requestId:newRid(),author:'A',id:br.id}),'FORBIDDEN');
 err_(post(tokA,{action:'copyRecipe',requestId:newRid(),author:'A',id:br.id,menuId:bMenu.id}),'FORBIDDEN');
 const ok1=ok_(post(tokA,{action:'copyRecipe',requestId:newRid(),author:'A',id:br.id,menuId:aMenu.id}));assert.equal(ok1.menuId,aMenu.id);assert.equal(ok1.ownerSite,'A');
});

// ---------- tolerance override ----------
run('setTolerance: only the override changes; menu version unchanged; stale menu save cannot clobber overrides; row still syncs',()=>{
 const c0=eval_("find_('메뉴',common.id,false)"),since=eval_("watermark_()");
 const afterA=ok_(post(tokA,{action:'setTolerance',requestId:newRid(),author:'A',id:c0.id,tolerancePct:7}));
 assert.equal(afterA.version,c0.version,'menu version must not change');assert.equal(JSON.parse(afterA.siteTolerancesJson).A,7);
 const afterB=ok_(post(tokB,{action:'setTolerance',requestId:newRid(),author:'B',id:c0.id,tolerancePct:12}));
 const o=JSON.parse(afterB.siteTolerancesJson);assert.equal(o.A,7);assert.equal(o.B,12);assert.equal(afterB.version,c0.version);
 // admin edits guide with a STALE override JSON in the payload: the override must survive
 const saved=ok_(post(tokAdmin,{action:'save',requestId:newRid(),author:'관리자',entity:'menus',id:c0.id,expectedVersion:c0.version,data:{guideG:123,siteTolerancesJson:'{}'}}));
 assert.equal(saved.guideG,123);const now=eval_("find_('메뉴',common.id,false)");assert.equal(JSON.parse(now.siteTolerancesJson).A,7);assert.equal(JSON.parse(now.siteTolerancesJson).B,12);
 // other sites' override never reachable
 err_(post(tokA,{action:'setTolerance',requestId:newRid(),author:'A',id:c0.id,ownerSite:'B',tolerancePct:1}),'FORBIDDEN');
 assert.ok(ok_(post(tokB,{action:'sync',entity:'menus',since})).items.some(m=>m.id===c0.id),'override change still reaches delta sync via updatedAt');
});

// ---------- read cache / account read ----------
run('request read cache: importPreview(50 rows) reads the 메뉴 sheet once; auth does not scan all accounts; no stale reads after commit',()=>{
 let menuReads=0,accReads=0;const sm=store.get('메뉴'),sa=store.get('사업장계정'),m0=sm.getDataRange.bind(sm),a0=sa.getDataRange.bind(sa);
 sm.getDataRange=()=>{menuReads++;return m0();};sa.getDataRange=()=>{accReads++;return a0();};
 try{
  const rows=Array.from({length:50},(_,i)=>({mode:'newMenu',policy:'skip',data:{name:'캐시시험 '+i+' '+crypto.randomUUID(),recipeCode:'CACHE-'+i+'-'+crypto.randomUUID().slice(0,6),weightBasis:'배식',guideG:100+i}}));
  const prev=ok_(post(tokA,{action:'importPreview',rows}));assert.equal(prev.rows.filter(r=>r.status==='ready').length,50);assert.equal(menuReads,1,'one sheet read for 50 rows');assert.equal(accReads,0,'auth reads one account row, not the account sheet');
  menuReads=0;const commit=ok_(post(tokA,{action:'importCommit',requestId:newRid(),author:'A',rows}));assert.equal(commit.success,50);
  // next request must see the committed rows (cache never survives a request / a commit)
  const dup=ok_(post(tokA,{action:'importPreview',rows:[rows[0]]}));assert.equal(dup.rows[0].status,'skip');
 }finally{sm.getDataRange=m0;sa.getDataRange=a0;}
 assert.equal(eval_("REQ_CACHE"),null);
});

// ---------- history archive ----------
run('archiveHistory: copy outside lock, verify, delete under lock; failures keep the source; old requestIds expire',()=>{
 const histBefore=()=>store.get('변경이력').rows.length;
 const mkOld=n=>eval_(`commit_(Array.from({length:${n}},(_,i)=>({sheet:'변경이력',value:{id:'2000-01-01T00:00:'+String(i).padStart(2,'0')+'.000Z|old-'+i,updatedAt:'2000-01-01T00:00:'+String(i).padStart(2,'0')+'.000Z',ownerSite:'A',actorId:'A',author:'x',requestId:'',entity:'menus',entityId:'e'+i,operation:'save'}})))`);
 mkOld(5);const total=histBefore();
 // 1) copy fails -> source intact, property unset
 failArchiveBatch=true;try{assert.throws(()=>eval_('archiveHistory()'));}finally{failArchiveBatch=false;}
 assert.equal(histBefore(),total);assert.equal(props.get('HISTORY_ARCHIVED_UNTIL')||null,null);
 // 2) copy silently lost -> verification refuses to delete
 dropArchive=true;try{assert.throws(()=>eval_('archiveHistory()'),e=>/보관 사본 검증/.test(e.message));}finally{dropArchive=false;}
 assert.equal(histBefore(),total);
 // 3) success
 archiveLockDepths.length=0;const res=eval_('archiveHistory()');assert.equal(res.archived,5);assert.equal(histBefore(),total-5);
 assert.ok(archiveLockDepths.length>=1&&archiveLockDepths.every(d=>d===0),'archive copy runs outside the lock');
 const arc=archiveStore.get('변경이력보관');assert.equal(arc.rows.length,6);assert.equal(arc.rows[0][0],'id');
 assert.equal(props.get('HISTORY_ARCHIVED_UNTIL'),'2000-01-01T00:00:04.000Z');
 // 4) rerun is idempotent (no duplicates), nothing left to archive
 assert.equal(eval_('archiveHistory()').archived,0);assert.equal(arc.rows.length,6);
 // 5) requestIds issued before the archive boundary can no longer be proven -> REQUEST_EXPIRED; current ones work; legacy-format rejected
 props.set('HISTORY_ARCHIVED_UNTIL','2002-01-01T00:00:00.000Z');
 err_(post(tokA,{action:'save',requestId:'r1000000000000-'+crypto.randomUUID(),author:'A',entity:'menus',data:{name:'경계 이전 요청',weightBasis:'배식'}}),'REQUEST_EXPIRED');
 props.set('HISTORY_ARCHIVED_UNTIL','2000-01-01T00:00:04.000Z');
 err_(post(tokA,{action:'save',requestId:crypto.randomUUID(),author:'A',entity:'menus',data:{name:'레거시 형식',weightBasis:'배식'}}),'REQUEST_EXPIRED');
 ok_(post(tokA,{action:'save',requestId:newRid(),author:'A',entity:'menus',data:{name:'보관 이후 요청',weightBasis:'배식'}}));
 props.delete('HISTORY_ARCHIVED_UNTIL');
});

assert.equal(lockDepth,0);
const report={environment:{node:process.version,platform:process.platform,arch:process.arch},scope:'v1.4 local mocked GAS/Drive adapters including controlled race interleavings; not live GAS timing, network, true concurrent LockService or mobile UI',tests:results.length,passed:results.filter(r=>r.result==='PASS').length,productionPbkdf2Ms:context.fullKdfMs,results};
fs.writeFileSync(__dirname+'/server-test-results.json',JSON.stringify(report,null,2));console.log(JSON.stringify({...report,results:undefined},null,2));

if(process.env.RUN_SMOKE==='1'){
 const samples=[],errors=[];
 eval_("props_().setProperty('MEASURE_LOGIN_ITERATIONS','600000')");
 for(let i=0;i<5;i++){
  try{const timing=eval_('measureLogin()');samples.push({...timing,runtime:'Node mock GAS adapter',sample:i+1});console.log('SMOKE_SAMPLE '+JSON.stringify({sample:i+1,hashMs:timing.hashMs}));}
  catch(e){errors.push({sample:i+1,code:e.appCode||'ERROR',message:e.message});}
 }
 const values=samples.map(x=>x.hashMs).sort((a,b)=>a-b),n=values.length;
 const smoke={environment:'Node '+process.version+' / Linux x64 / mocked GAS services',actualGas:false,iterations:600000,requestedSamples:5,successes:n,medianHashMs:n?(n%2?values[(n-1)/2]:(values[n/2-1]+values[n/2])/2):null,errors,samples};
 fs.writeFileSync(__dirname+'/smoke-results.json',JSON.stringify(smoke,null,2));console.log('SMOKE_RESULT '+JSON.stringify({...smoke,samples:undefined}));if(errors.length)process.exitCode=1;
}
