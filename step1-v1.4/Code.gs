/** 인당량 가이드 / STEP 1 / GAS V8. Advanced Sheets v4 required.
 * UI permissions are convenience only: ALL authorization is enforced here.
 * Never log requests, passwords, raw tokens or account secret fields.
 * Sheets must not be edited directly while the service is running.
 */
const CFG = Object.freeze({
  VERSION: '1.4.0-step1', SESSION_HOURS: 8, LOCK_MINUTES: 15,
  MAX_FAILURES: 5, PASSWORD_ITERATIONS: 600000, PAGE_SIZE: 200, MENU_PAGE_SIZE: 1000,
  SESSION_CLEANUP_BATCH: 100, CLEANUP_SCAN_LIMIT: 100, CLEANUP_BUDGET_MS: 240000, RECEIPT_RETENTION_DAYS: 7, MEASURE_STALE_HOURS: 24,
  MAX_BODY: 250000, MAX_BODY_PHOTO: 560000, MAX_IMPORT: 50, MAX_INGREDIENTS: 80,
  PHOTO_MAX_BYTES: 300000, THUMB_MAX_BYTES: 40000, MAX_STANDARD_PHOTOS: 3, MAX_MEASURED_PHOTOS: 2,
  PHOTO_RETENTION_DAYS: 30, PHOTO_ORPHAN_GRACE_MINUTES: 60, PHOTO_CLEANUP_BATCH: 100,
  HISTORY_RETAIN_DAYS: 400, HISTORY_ARCHIVE_BATCH: 200, RECIPE_RESTORE_DAYS: 30,
  SHARE_RECIPES: true, SHARE_MENUS: true, SHARE_MEASUREMENTS: false
});
const META = ['id','ownerSite','version','updatedAt','deleted'];
const HEADERS = {
  '사업장계정': [...META,'siteName','role','salt','passwordHash','iterations','active','failures','lockedUntil','authVersion'],
  '메뉴': [...META,'name','recipeCode','ingredientCode','guideG','weightBasis','yieldPct','tolerancePct','siteTolerancesJson','allergens','scope','verification','author'],
  '실측기록': [...META,'menuId','actualG','weightBasis','measuredOn','author','visual','memo'],
  '레시피': [...META,'menuId','name','typeId','baseServings','container','servingSalinity','potSalinity','notes','mainIngredientId','verification','author','copiedFrom'],
  '레시피재료': [...META,'recipeId','name','quantity','unit','quantityText','required','note','sortOrder'],
  '레시피유형': [...META,'name','sortOrder','author'],
  '변경이력': ['id','updatedAt','ownerSite','actorId','author','requestId','requestHash','entity','entityId','operation','beforeJson','afterJson','resultJson'],
  '세션': ['id','ownerSite','accountId','authVersion','createdAt','expiresAt','revoked'],
  '완료영수증': ['id','updatedAt','ownerSite','actorId','requestId','requestHash','resultJson'],
  '사진': [...META,'menuId','measurementId','kind','fileId','thumbFileId','caption','takenAt','deletedAt','author']
};
const ENTITIES = {menus:'메뉴',measurements:'실측기록',recipes:'레시피',types:'레시피유형',photos:'사진'};
const FIELDS = {
  menus: HEADERS['메뉴'].slice(5).filter(k=>k!=='author'&&k!=='siteTolerancesJson'),
  measurements: HEADERS['실측기록'].slice(5).filter(k=>k!=='author'),
  recipes: HEADERS['레시피'].slice(5).filter(k=>!['author','copiedFrom'].includes(k)),
  types: ['name','sortOrder'],
  photos: ['caption','takenAt']
};
function fail_(code,message,details) { const e=new Error(message); e.appCode=code; e.details=details; throw e; }
function need_(ok,message) { if(!ok) fail_('VALIDATION',message); }
function props_(){ return PropertiesService.getScriptProperties(); }
function db_(){ const id=props_().getProperty('SPREADSHEET_ID'); need_(id,'SPREADSHEET_ID 설정 필요'); return SpreadsheetApp.openById(id); }
function uid_(){ return Utilities.getUuid(); }
function now_(){ return new Date().toISOString(); }
function stamp_(){ const p=props_(); const n=Math.max(Date.now(),Number(p.getProperty('LAST_WRITE_MS')||0)+1); p.setProperty('LAST_WRITE_MS',String(n)); return new Date(n).toISOString(); }
function text_(v,max,required){ need_(typeof v==='string' || v===undefined || v===null,'문자열 형식 필요'); const s=String(v??'').trim(); need_(s.length<=max && (!required||s.length>0),'문자 길이/필수값 확인'); return s; }
function num_(v,min,max,required){ if(v===''||v===null||v===undefined){need_(!required,'필수 숫자 누락');return null;} need_(typeof v==='number' && Number.isFinite(v) && v>=min && v<=max,'숫자 범위/형식 확인'); return v; }
function pick_(o,keys){ const r={}; keys.forEach(k=>{if(Object.prototype.hasOwnProperty.call(o,k))r[k]=o[k];}); return r; }
function clean_(o){ const r={...o}; delete r._row; return r; }
function json_(v){return ContentService.createTextOutput(JSON.stringify(v)).setMimeType(ContentService.MimeType.JSON);}
// Request-scope read cache: active only inside dispatch_ (one doPost). Dropped on lock entry and after every commit.
let REQ_CACHE=null;
function cacheStart_(){REQ_CACHE={};}
function cacheStop_(){REQ_CACHE=null;}
function cacheDrop_(){if(REQ_CACHE)REQ_CACHE={};}
function locked_(fn){const l=LockService.getScriptLock();if(!l.tryLock(10000))fail_('BUSY','저장 처리 중입니다. 같은 requestId로 재시도하세요.');cacheDrop_();try{return fn();}finally{l.releaseLock();}}
function doGet(){return json_({ok:true,data:{service:'인당량 가이드',version:CFG.VERSION,method:'POST'}});}
function doPost(e){
  try { const raw=e&&e.postData&&e.postData.contents; need_(typeof raw==='string'&&raw.length<=CFG.MAX_BODY_PHOTO,'요청 크기/형식 확인');
    let q;try{q=JSON.parse(raw);}catch(_){fail_('VALIDATION','JSON 형식 오류');}
    need_(q&&typeof q==='object'&&!Array.isArray(q),'요청 객체 필요');
    need_(raw.length<=CFG.MAX_BODY||q.action==='photoUpload','요청 크기/형식 확인');
    // No cookies / query-string tokens / JSONP / no-cors. Bearer token in JSON body only.
    return json_({ok:true,data:dispatch_(q)});
  } catch(e2){return json_({ok:false,error:{code:e2.appCode||'SERVER_ERROR',message:e2.appCode?e2.message:'서버 처리 실패. 입력을 보존하고 같은 요청으로 재시도하세요.',details:e2.appCode?e2.details:undefined}});}
}
function read_(name){
 if(REQ_CACHE&&REQ_CACHE[name])return REQ_CACHE[name];
 const sh=db_().getSheetByName(name);need_(sh,'초기화 필요: '+name);
 const vals=sh.getDataRange().getValues();need_(JSON.stringify(vals[0])===JSON.stringify(HEADERS[name]),'시트 헤더 불일치: '+name);
 const rows=vals.slice(1).map((r,i)=>{const o={_row:i+2};HEADERS[name].forEach((h,j)=>o[h]=r[j]===''?null:r[j]);return o;}).filter(r=>r.id);
 if(REQ_CACHE)REQ_CACHE[name]=rows;return rows;
}
function find_(name,id,allowDeleted){const r=read_(name).find(x=>x.id===id);if(!r||(!allowDeleted&&r.deleted))fail_('NOT_FOUND','자료를 찾을 수 없습니다.');return r;}
function rowById_(name,id){
 const sh=db_().getSheetByName(name);need_(sh,'setup()으로 시트를 초기화하세요: '+name);
 if(sh.getLastRow()<2)return null;
 const match=sh.getRange(2,1,sh.getLastRow()-1,1).createTextFinder(id).matchEntireCell(true).matchCase(true).useRegularExpression(false).findNext();
 if(!match)return null;
 const row=match.getRow(),values=sh.getRange(row,1,1,HEADERS[name].length).getValues()[0],out={_row:row};
 // Physical maintenance can shift rows between read calls. Never return a different row.
 if(values[0]!==id)fail_('BUSY','자료 정리 중입니다. 잠시 후 다시 조회하세요.');
 HEADERS[name].forEach((k,i)=>out[k]=values[i]===''?null:values[i]);return out;
}
function watermark_(){return rowById_('완료영수증','__watermark__')?.updatedAt||'1970-01-01T00:00:00.000Z';}
function cells_(name,obj){return {values:HEADERS[name].map(k=>{const v=obj[k];return {userEnteredValue:v===null||v===undefined?{stringValue:''}:typeof v==='number'?{numberValue:v}:typeof v==='boolean'?{boolValue:v}:{stringValue:String(v)}};})};}
function commit_(changes){
 // One atomic Sheets API batch includes data, ingredient rows and audit/idempotency receipt.
 // Explicit stringValue prevents formula injection (=, +, -, @) at the storage boundary.
 const ss=db_(), requests=[];changes=changes.slice();
 // The sync boundary advances atomically WITH data, never at stamp reservation time.
 // Readers need no ScriptLock and cannot skip a write that has not committed yet.
 const domain=Object.values(ENTITIES),times=changes.filter(c=>domain.includes(c.sheet)).map(c=>c.value.updatedAt).filter(Boolean);
 if(times.length){const old=rowById_('완료영수증','__watermark__');const at=times.reduce((m,x)=>x>m?x:m,old?.updatedAt||'1970-01-01T00:00:00.000Z');changes.push({sheet:'완료영수증',value:{...(old||{}),id:'__watermark__',updatedAt:at}});}
 changes.forEach(c=>{const sh=ss.getSheetByName(c.sheet);const row=c.value._row;
   if(row) requests.push({updateCells:{start:{sheetId:sh.getSheetId(),rowIndex:row-1,columnIndex:0},rows:[cells_(c.sheet,c.value)],fields:'userEnteredValue'}});
   else requests.push({appendCells:{sheetId:sh.getSheetId(),rows:[cells_(c.sheet,c.value)],fields:'userEnteredValue'}});
 });
 changes.forEach(c=>Object.values(c.value).forEach(v=>need_(typeof v!=='string'||v.length<=45000,'저장 셀 길이 초과: 재료 비고·메모를 줄이세요.')));
 try{if(requests.length)Sheets.Spreadsheets.batchUpdate({requests},ss.getId());}finally{cacheDrop_();}
}
function admin_(a){if(a.role!=='admin')fail_('FORBIDDEN','관리자 권한이 필요합니다.');}
function visible_(a,entity,r){if(a.role==='admin'||r.ownerSite===a.ownerSite)return true;
 if(entity==='menus')return r.scope==='all'||CFG.SHARE_MENUS;
 if(entity==='recipes')return CFG.SHARE_RECIPES;
 if(entity==='measurements')return CFG.SHARE_MEASUREMENTS;
 if(entity==='photos')return r.kind==='STANDARD'||(r.kind==='MEASURED'&&CFG.SHARE_MEASUREMENTS);
 return entity==='types';
}
function writable_(a,entity,r){if(a.role==='admin')return;if(entity==='types'||r.ownerSite!==a.ownerSite||(entity==='menus'&&r.scope==='all'))fail_('FORBIDDEN','본인 사업장 자료만 수정할 수 있습니다.');}
function tokenHash_(token){need_(typeof token==='string'&&token.length>=32&&token.length<=300,'세션 토큰 필요');return hex_(sha_(utf8_(token)));}
function auth_(token,context){
 const sessionId=tokenHash_(token); // Exactly once per authenticated request, independent of row count.
 const s=rowById_('세션',sessionId);
 if(!s||s.revoked||s.expiresAt<=now_())fail_('UNAUTHORIZED','세션이 만료되었거나 유효하지 않습니다.');
 const a=rowById_('사업장계정',s.accountId);
 if(!a||a.deleted||!a.active||a.authVersion!==s.authVersion)fail_('UNAUTHORIZED','계정이 변경되었습니다. 다시 로그인하세요.');
 if(context){context.session=s;context.sessionId=sessionId;}return a;
}
function login_(q,timing){
 const started=Date.now(),id=text_(q.siteId,60,true),pw=text_(q.password,256,true);
 const snapshot=rowById_('사업장계정',id);
 if(!snapshot||snapshot.deleted||!snapshot.active)fail_('LOGIN_FAILED','사업장ID 또는 비밀번호를 확인하세요.');
 if(snapshot.lockedUntil&&snapshot.lockedUntil>now_())fail_('LOCKED','로그인 잠금 상태입니다.',{lockedUntil:snapshot.lockedUntil});
 const hashStart=Date.now(),matches=equal_(password_(pw,snapshot.salt,snapshot.iterations),snapshot.passwordHash),hashEnd=Date.now();
 if(timing){timing.accountReadMs=hashStart-started;timing.hashMs=hashEnd-hashStart;}
 // Expensive password verification is OUTSIDE ScriptLock. Only reread/update is serialized.
 try{return locked_(()=>{
  const entered=Date.now();if(timing)timing.lockWaitMs=entered-hashEnd;
  try{
   const a=rowById_('사업장계정',id);
   if(!a||a.deleted||!a.active)fail_('LOGIN_FAILED','사업장ID 또는 비밀번호를 확인하세요.');
   if(a.authVersion!==snapshot.authVersion||a.passwordHash!==snapshot.passwordHash||a.salt!==snapshot.salt||a.iterations!==snapshot.iterations)fail_('LOGIN_RETRY','검증 중 계정이 변경되었습니다. 다시 로그인하세요.');
   const current=now_();
   if(a.lockedUntil&&a.lockedUntil>current)fail_('LOCKED','로그인 잠금 상태입니다.',{lockedUntil:a.lockedUntil});
   if(a.lockedUntil&&a.lockedUntil<=current){a.failures=0;a.lockedUntil=null;}
   if(!matches){
    a.failures=Number(a.failures||0)+1;const lockChanges=[{sheet:'사업장계정',value:a}];
    if(a.failures>=CFG.MAX_FAILURES){a.lockedUntil=new Date(Date.now()+CFG.LOCK_MINUTES*60000).toISOString();
     lockChanges.push({sheet:'변경이력',value:{id:current+'|'+uid_(),updatedAt:current,ownerSite:a.ownerSite,actorId:'system',author:'system',requestId:'',requestHash:'',entity:'accounts',entityId:a.id,operation:'locked',beforeJson:'',afterJson:JSON.stringify({failures:a.failures,lockedUntil:a.lockedUntil})}});}
    commit_(lockChanges);fail_('LOGIN_FAILED','사업장ID 또는 비밀번호를 확인하세요.');
   }
   a.failures=0;a.lockedUntil=null;const token=uid_()+uid_(),sessionId=tokenHash_(token),expiresAt=new Date(Date.now()+CFG.SESSION_HOURS*3600000).toISOString();
   commit_([{sheet:'사업장계정',value:a},{sheet:'세션',value:{id:sessionId,ownerSite:a.ownerSite,accountId:a.id,authVersion:a.authVersion,createdAt:current,expiresAt,revoked:false}}]);
   return {token,expiresAt,account:publicAccount_(a),demo:true};
  }finally{if(timing)timing.lockedMs=Date.now()-entered;}
 });}finally{if(timing)timing.totalMs=Date.now()-started;}
}
function publicAccount_(a){return pick_(a,['id','ownerSite','siteName','role','active','version','updatedAt','deleted','lockedUntil']);}
function dispatch_(q){cacheStart_();try{return route_(q);}finally{cacheStop_();}}
function route_(q){
 if(q.action==='login')return login_(q);
 if(q.action==='photoUpload')return photoUpload_(q); // Drive I/O outside ScriptLock

 // Authentication for writes is performed after acquiring the lock; stale roles cannot write.
 if(['save','delete','restore','copyRecipe','accountSave','importCommit','setTolerance','logout','photoDelete','photoRestore','accountUnlock'].includes(q.action))return locked_(()=>{
  const context={},a=auth_(q.token,context);
  if(q.action==='logout'){commit_([{sheet:'세션',value:{...context.session,revoked:true}}]);return {loggedOut:true};}
  return mutate_(a,q);
 });
 // All read-only routes below run without LockService, including importPreview.
 const a=auth_(q.token);
 switch(q.action){
 case 'me':return {account:publicAccount_(a),config:{shareRecipes:CFG.SHARE_RECIPES,shareMenus:CFG.SHARE_MENUS,shareMeasurements:CFG.SHARE_MEASUREMENTS},demo:true};
 case 'sites':return read_('사업장계정').filter(x=>!x.deleted&&x.active).map(x=>pick_(x,['id','ownerSite','siteName']));
 case 'sync':return sync_(a,q,false);
 case 'backup':return sync_(a,q,true);
 case 'detail':return detail_(a,q.entity,q.id);
 case 'history':return history_(a,q);
 case 'scaleRecipe':{const r=detail_(a,'recipes',q.id);return scale_(r,r.ingredients,q.targetServings);}
 case 'compareMeasurement':{const m=detail_(a,'measurements',q.id),menu=detail_(a,'menus',m.menuId);return ratio_(menu,m,m.ownerSite);}
 case 'accounts':admin_(a);return read_('사업장계정').map(publicAccount_);
 case 'importPreview':return importPreview_(a,q);
 case 'photoGet':return photoGet_(a,q);
 case 'photoList':return photoList_(a,q);
 default:fail_('BAD_ACTION','지원하지 않는 요청입니다.');
 }
}
function detail_(a,entity,id){need_(ENTITIES[entity],'자료 유형 확인');const r=find_(ENTITIES[entity],id,false);if(!visible_(a,entity,r))fail_('FORBIDDEN','열람 권한이 없습니다.');const result=entity==='photos'?photoPublic_(r):clean_(r);
 if(entity==='recipes')result.ingredients=read_('레시피재료').filter(i=>i.recipeId===id&&!i.deleted).sort((x,y)=>x.sortOrder-y.sortOrder).map(clean_);
 if(entity==='menus'){
 result.measurements=read_('실측기록').filter(i=>i.menuId===id&&!i.deleted&&visible_(a,'measurements',i)).sort((x,y)=>String(y.measuredOn).localeCompare(String(x.measuredOn))||y.updatedAt.localeCompare(x.updatedAt)).slice(0,100).map(clean_);
 result.recipes=read_('레시피').filter(i=>i.menuId===id&&!i.deleted&&visible_(a,'recipes',i)).map(i=>pick_(i,['id','name','ownerSite','version','updatedAt']));
 result.photos=read_('사진').filter(i=>i.menuId===id&&!i.deleted&&visible_(a,'photos',i)).map(photoPublic_);
 }return result;
}
function sign_(obj){const s=JSON.stringify(obj);return Utilities.base64EncodeWebSafe(s)+'.'+hex_(hmac_(utf8_(secret_()),utf8_(s)));}
function unsign_(value){try{const p=value.split('.'),s=Utilities.newBlob(Utilities.base64DecodeWebSafe(p[0])).getDataAsString();need_(p.length===2&&equal_(p[1],hex_(hmac_(utf8_(secret_()),utf8_(s)))),'커서 서명 불일치');return JSON.parse(s);}catch(_){fail_('BAD_CURSOR','동기화 커서 오류. 마지막 완료 시점부터 다시 요청하세요.');}}
function secret_(){const s=props_().getProperty('SERVER_SECRET');need_(s&&s.length>=32,'서버 초기화 필요');return s;}
function sync_(a,q,backup){
 const ent=q.entity;need_(ENTITIES[ent],'동기화 유형 확인');
 let c=q.cursor?unsign_(q.cursor):{entity:ent,account:a.id,authVersion:a.authVersion,backup,since:q.since||'1970-01-01T00:00:00.000Z',until:watermark_(),after:''};
 need_(c.entity===ent&&c.account===a.id&&c.authVersion===a.authVersion&&c.backup===backup,'커서 범위 불일치');
 need_(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(c.since)&&c.since<=c.until,'동기화 시각 확인');
 const key=r=>r.updatedAt+'|'+r.id;
 const linked=backup&&ent==='menus'?new Set([...read_('레시피'),...read_('실측기록')].filter(r=>r.ownerSite===a.ownerSite).map(r=>r.menuId)):new Set();
 const rows=read_(ENTITIES[ent]).filter(r=>visible_(a,ent,r)&&(!backup||a.role==='admin'||r.ownerSite===a.ownerSite||ent==='types'||(ent==='photos'&&r.kind==='STANDARD')||(ent==='menus'&&(r.scope==='all'||linked.has(r.id))))&&r.updatedAt>c.since&&r.updatedAt<=c.until&&key(r)>c.after).sort((x,y)=>key(x).localeCompare(key(y)));
 const page=rows.slice(0,ent==='menus'?CFG.MENU_PAGE_SIZE:CFG.PAGE_SIZE);let items=page.map(ent==='photos'?photoPublic_:clean_);
 if(ent==='recipes'){
  if(backup){const all=read_('레시피재료');items=items.map(r=>({...r,ingredients:all.filter(i=>i.recipeId===r.id).map(clean_)}));}
  else items=items.map(r=>pick_(r,[...META,'menuId','name','typeId','baseServings','container','servingSalinity','potSalinity','verification']));
 }
 if(rows.length>page.length)c.after=key(page[page.length-1]);
 return {items,nextCursor:rows.length>page.length?sign_(c):null,checkpoint:c.until,complete:rows.length<=page.length,demo:true};
}
function history_(a,q){need_(ENTITIES[q.entity],'자료 유형 확인');const r=find_(ENTITIES[q.entity],q.id,true);if(!visible_(a,q.entity,r))fail_('FORBIDDEN','열람 권한 없음');
 const before=q.before||'9999';return read_('변경이력').filter(x=>x.entity===q.entity&&x.entityId===q.id&&x.id<before).sort((x,y)=>y.id.localeCompare(x.id)).slice(0,100).map(x=>pick_(x,['id','updatedAt','ownerSite','author','operation','beforeJson','afterJson']));}
function requestHash_(q){
 const body=Object.fromEntries(Object.entries(q).filter(([k])=>k!=='token'));
 // Large base64 payloads are digested natively (pure-JS HMAC over 400KB would be slow).
 if(q.action==='photoUpload')['data','thumb'].forEach(k=>{if(typeof body[k]==='string')body[k]='sha256:'+hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,body[k],Utilities.Charset.UTF_8));});
 return hex_(hmac_(utf8_(secret_()),utf8_(JSON.stringify(body))));
}
function receiptId_(actorId,requestId){return hex_(sha_(utf8_(JSON.stringify([actorId,requestId]))));}
function completedRequest_(actorId,requestId){
 const sh=db_().getSheetByName('변경이력'),col=HEADERS['변경이력'].indexOf('requestId')+1;
 if(sh.getLastRow()<2)return false;
 const matches=sh.getRange(2,col,sh.getLastRow()-1,1).createTextFinder(requestId).matchEntireCell(true).matchCase(true).useRegularExpression(false).findAll();
 return matches.some(m=>{const v=sh.getRange(m.getRow(),1,1,HEADERS['변경이력'].length).getValues()[0];return v[HEADERS['변경이력'].indexOf('actorId')]===actorId&&v[col-1]===requestId;});
}
/** New recommended ID: r + 13-digit epochMs + '-' + UUID. Legacy IDs stay supported. */
function recentRequestId_(id,currentMs){
 const match=/^r(\d{13})-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(id);
 if(!match)return false;
 const issued=Number(match[1]),now=currentMs===undefined?Date.now():currentMs;
 need_(Number.isSafeInteger(issued)&&issued>0&&issued<=now,'requestId의 시각이 올바르지 않거나 미래 시각입니다.');
 // At exactly seven days, use durable completion lookup to match cleanup's >= boundary.
 return now-issued<CFG.RECEIPT_RETENTION_DAYS*86400000;
}
function requestIssuedMs_(id){const m=/^r(\d{13})-[0-9a-f-]{36}$/i.exec(id);return m?Number(m[1]):null;}
function mutate_(a,q,ctx){
 need_(typeof q.requestId==='string'&&/^[A-Za-z0-9_-]{16,100}$/.test(q.requestId),'고유 requestId 필요');
 const recent=recentRequestId_(q.requestId),author=text_(q.author,60,true),hash=requestHash_(q);
 const receiptId=receiptId_(a.id,q.requestId),receipt=rowById_('완료영수증',receiptId);
 if(receipt){if(receipt.requestHash!==hash)fail_('REQUEST_REUSED','다른 내용에 같은 requestId를 사용할 수 없습니다.');return JSON.parse(receipt.resultJson);}
 const archivedUntil=props_().getProperty('HISTORY_ARCHIVED_UNTIL');
 if(archivedUntil){const issued=requestIssuedMs_(q.requestId);if(issued===null||new Date(issued).toISOString()<=archivedUntil)fail_('REQUEST_EXPIRED','변경이력 보관 이전의 requestId입니다. 저장 결과를 조회한 뒤 새 작업으로 진행하세요.');}
 if(!recent&&completedRequest_(a.id,q.requestId))fail_('REQUEST_EXPIRED','완료 영수증 보관기간이 지났습니다. 저장 결과를 조회한 뒤 새 작업으로 진행하세요.');
 const at=stamp_(),changes=[],events=[];let result;
 if(q.action==='setTolerance')result=setTolerance_(a,q,at,changes,events);
 else if(q.action==='accountSave')result=accountSave_(a,q,at,changes,events);
 else if(q.action==='importCommit')result=importCommit_(a,q,at,changes,events);
 else if(q.action==='copyRecipe')result=copyRecipe_(a,q,at,changes,events);
 else if(q.action==='photoUpload')result=photoSave_(a,q,ctx,at,changes,events);
 else if(q.action==='photoDelete'||q.action==='photoRestore')result=photoToggle_(a,q,at,changes,events);
 else if(q.action==='accountUnlock')result=accountUnlock_(a,q,at,changes,events);
 else result=saveEntity_(a,q,at,changes,events);
 events.forEach((v,i)=>changes.push({sheet:'변경이력',value:{id:at+'|'+uid_(),updatedAt:at,ownerSite:v.after?.ownerSite||v.before?.ownerSite||a.ownerSite,actorId:a.id,author,requestId:q.requestId,requestHash:hash,entity:v.entity,entityId:v.after?.id||v.before?.id,operation:v.operation||q.action,beforeJson:JSON.stringify(v.before||null),afterJson:JSON.stringify(v.after||null)}}));
 changes.push({sheet:'변경이력',value:{id:at+'|'+uid_(),updatedAt:at,ownerSite:a.ownerSite,actorId:a.id,author,requestId:q.requestId,requestHash:hash,entity:'request',entityId:q.requestId,operation:'request-completed'}});
 changes.push({sheet:'완료영수증',value:{id:receiptId,updatedAt:at,ownerSite:a.ownerSite,actorId:a.id,requestId:q.requestId,requestHash:hash,resultJson:JSON.stringify(result)}});
 commit_(changes);if(ctx)ctx.committed=true;return result;
}
function expected_(old,version){if(old&&old.version!==version)fail_('CONFLICT','다른 사용자가 먼저 수정했습니다. 최신 자료와 입력값을 비교하세요.',{current:clean_(old)});if(!old)need_(version===undefined||version===null||version===0,'신규 버전은 0');}
function setTolerance_(a,q,at,changes,events){
 const old=find_('메뉴',q.id,false);need_(old.scope==='all'||old.ownerSite===a.ownerSite||a.role==='admin','해당 사업장에 적용할 수 없는 기준');// v1.4: the per-site override is the only thing that changes. Menu version is NOT bumped (no CONFLICT for other sites'
 // menu edits); menu saves can no longer carry siteTolerancesJson, so overrides cannot be clobbered by a stale save.
 const owner=a.role==='admin'?site_(q.ownerSite||a.ownerSite):a.ownerSite;
 if(a.role!=='admin'&&q.ownerSite&&q.ownerSite!==owner)fail_('FORBIDDEN','타 사업장 허용 편차 변경 불가');
 const tolerance=num_(q.tolerancePct,0,100,false),t=JSON.parse(old.siteTolerancesJson||'{}');if(tolerance===null)delete t[owner];else t[owner]=tolerance;
 const next={...old,siteTolerancesJson:JSON.stringify(t),updatedAt:at};
 changes.push({sheet:'메뉴',value:next});events.push({entity:'menus',before:clean_(old),after:clean_(next)});return clean_(next);
}
function site_(id){const a=read_('사업장계정').find(x=>x.id===id&&x.active&&!x.deleted);need_(a,'유효한 사업장 필요');return a.ownerSite;}
function saveEntity_(a,q,at,changes,events){
 const entity=q.entity,table=ENTITIES[entity];need_(table,'자료 유형 확인');need_(entity!=='photos','사진은 photoUpload/photoDelete/photoRestore 경로로만 변경할 수 있습니다.');let old=q.id?find_(table,q.id,true):null;
 if(old)writable_(a,entity,old);else if(entity==='types')admin_(a);
 expected_(old,q.expectedVersion);
 if(q.action==='delete'||q.action==='restore'){
  if(entity!=='recipes')admin_(a);need_(old,'대상 ID 필요');need_((q.action==='restore')===Boolean(old.deleted),'삭제 상태 확인');
  const deleting=q.action==='delete',reason=entity==='recipes'&&deleting?text_(q.deleteReason,200,true):'';
  if(entity==='recipes'&&!deleting&&a.role!=='admin')need_(Date.now()-Date.parse(old.updatedAt)<=CFG.RECIPE_RESTORE_DAYS*86400000,'복원 가능 기간('+CFG.RECIPE_RESTORE_DAYS+'일)이 지났습니다. 관리자에게 문의하세요.');
  const next={...old,deleted:deleting,version:old.version+1,updatedAt:at,author:q.author};
  if(q.action==='delete'){
   if(entity==='menus')need_(!read_('레시피').some(r=>r.menuId===old.id&&!r.deleted)&&!read_('실측기록').some(r=>r.menuId===old.id&&!r.deleted),'연결 레시피·실측을 먼저 삭제하세요.');
   if(entity==='types')need_(!read_('레시피').some(r=>r.typeId===old.id&&!r.deleted),'사용 중인 유형은 삭제할 수 없습니다.');
  }else validate_(a,entity,next,old);
  cascade_(entity,old,deleting,at,changes);
  changes.push({sheet:table,value:next});events.push({entity,before:clean_(old),after:{...clean_(next),...(reason?{deleteReason:reason}:{})}});return clean_(next);
 }
 need_(q.action==='save','저장 동작 확인');need_(!old||!old.deleted,'삭제 자료는 관리자가 먼저 복구해야 합니다.');
 const input=q.data||{};const owner=old?old.ownerSite:a.role==='admin'?site_(q.ownerSite||a.ownerSite):a.ownerSite;
 if(a.role!=='admin'&&q.ownerSite&&q.ownerSite!==a.ownerSite)fail_('FORBIDDEN','타 사업장 소유로 저장 불가');
 const next={...(old||{}),...pick_(input,FIELDS[entity]),id:old?.id||uid_(),ownerSite:owner,version:(old?.version||0)+1,updatedAt:at,deleted:false,author:text_(q.author,60,true)};
 if(entity==='menus'&&!old){next.scope=a.role==='admin'?(input.scope||'site'):'site';next.verification='미검증';}
 if(entity==='recipes'&&!old)next.verification='미검증';
 if(a.role!=='admin'){
  if('verification'in input&&input.verification!==(old?.verification||'미검증'))fail_('FORBIDDEN','검증 상태는 관리자만 변경할 수 있습니다.');
  if(entity==='menus'&&input.scope&&input.scope!=='site')fail_('FORBIDDEN','공통 기준은 관리자만 등록할 수 있습니다.');
 }
 validate_(a,entity,next,old);
 let ingredients;
 if(entity==='recipes'){
  need_(Array.isArray(q.ingredients),'레시피 저장 시 전체 재료 목록 필요');
  ingredients=ingredients_(q.ingredients,next,at);
  need_(!next.mainIngredientId||ingredients.some(i=>i.id===next.mainIngredientId&&i.quantity!==null),'주재료 ID/수량 확인');
  const prev=old?read_('레시피재료').filter(i=>i.recipeId===old.id):[];
  const ids=new Set(ingredients.map(i=>i.id));
  ingredients.forEach(i=>{const p=prev.find(v=>v.id===i.id);if(p){i._row=p._row;i.version=p.version+1;}changes.push({sheet:'레시피재료',value:i});});
  prev.filter(i=>!ids.has(i.id)&&!i.deleted).forEach(i=>changes.push({sheet:'레시피재료',value:{...i,deleted:true,version:i.version+1,updatedAt:at}}));
  events.push({entity,before:old?{...clean_(old),ingredients:prev.filter(i=>!i.deleted).map(clean_)}:null,after:{...clean_(next),ingredients:ingredients.map(clean_)}});
 }else events.push({entity,before:old?clean_(old):null,after:clean_(next)});
 changes.push({sheet:table,value:next});return {...clean_(next),...(ingredients?{ingredients:ingredients.map(clean_)}:{})};
}
/** Children deleted together share the parent's deletion stamp, so restore brings back only those (never earlier edit-tombstones). */
function cascade_(entity,old,deleting,at,changes){
 const flip=(sheet,rows,stampField)=>rows.forEach(r=>changes.push({sheet,value:{...r,deleted:deleting,version:r.version+1,updatedAt:at,...(sheet==='사진'?{deletedAt:deleting?at:''}:{})}}));
 if(entity==='recipes'){const kids=read_('레시피재료').filter(i=>i.recipeId===old.id);flip('레시피재료',deleting?kids.filter(i=>!i.deleted):kids.filter(i=>i.deleted&&i.updatedAt===old.updatedAt));}
 const photos=entity==='measurements'?read_('사진').filter(p=>p.measurementId===old.id):entity==='menus'?read_('사진').filter(p=>p.kind==='STANDARD'&&p.menuId===old.id):null;
 if(photos)flip('사진',deleting?photos.filter(p=>!p.deleted):photos.filter(p=>p.deleted&&p.deletedAt===old.updatedAt&&p.fileId));
}
function validate_(a,e,n,old){
 if(e==='menus'){
  n.name=text_(n.name,200,true);n.recipeCode=text_(n.recipeCode,80);n.ingredientCode=text_(n.ingredientCode,80);
  n.guideG=num_(n.guideG,0,100000,false);n.yieldPct=num_(n.yieldPct,0,1000,false);n.tolerancePct=num_(n.tolerancePct,0,100,false);
  need_(['조리 전','조리 후','배식'].includes(n.weightBasis),'중량 기준 선택');need_(['site','all'].includes(n.scope),'적용 범위 확인');
  if(old)need_(n.scope===old.scope,'적용 범위는 생성 후 변경 불가: 별도 기준을 등록하세요.');
  n.allergens=text_(n.allergens,500);n.siteTolerancesJson=n.siteTolerancesJson||'{}';let t;
  try{t=JSON.parse(n.siteTolerancesJson);}catch(_){fail_('VALIDATION','사업장별 허용 편차 JSON 오류');}
  need_(t&&typeof t==='object'&&!Array.isArray(t),'사업장 편차 형식 오류');Object.keys(t).forEach(s=>{site_(s);num_(t[s],0,100,true);});
  if(a.role!=='admin')need_(Object.keys(t).every(s=>s===a.ownerSite),'타 사업장 편차 설정 불가');
  n.siteTolerancesJson=JSON.stringify(t);
  // Nonempty recipe codes unique within a scope. Ingredient codes may legitimately repeat.
  if(n.recipeCode)need_(!read_('메뉴').some(r=>!r.deleted&&r.id!==n.id&&r.recipeCode===n.recipeCode&&r.scope===n.scope&&(n.scope==='all'||r.ownerSite===n.ownerSite)),'중복 레시피코드: 기존 메뉴를 선택하세요.');
 }else if(e==='measurements'){
  const m=find_('메뉴',n.menuId,false);need_(m.scope==='all'||m.ownerSite===n.ownerSite,'타 사업장 전용 메뉴에 실측 추가 불가');
  n.actualG=num_(n.actualG,0,100000,true);need_(['조리 전','조리 후','배식'].includes(n.weightBasis),'실측 중량 기준 선택');
  need_(typeof n.measuredOn==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(n.measuredOn)&&!isNaN(Date.parse(n.measuredOn))&&new Date(n.measuredOn).toISOString().slice(0,10)===n.measuredOn,'측정일 YYYY-MM-DD 확인');
  n.visual=text_(n.visual,500);n.memo=text_(n.memo,1500);
 }else if(e==='recipes'){
  const m=find_('메뉴',n.menuId,false);need_(m.scope==='all'||m.ownerSite===n.ownerSite,'레시피는 공통 메뉴 또는 같은 사업장 메뉴에만 연결할 수 있습니다.');find_('레시피유형',n.typeId,false);
  n.name=text_(n.name,200,true);n.baseServings=num_(n.baseServings,0.01,1000000,true);n.container=text_(n.container,120);
  n.servingSalinity=num_(n.servingSalinity,0,100,false);n.potSalinity=num_(n.potSalinity,0,100,false);n.notes=text_(n.notes,1500);n.mainIngredientId=text_(n.mainIngredientId,80);
 }else if(e==='types'){
  n.name=text_(n.name,60,true);n.sortOrder=num_(n.sortOrder??0,0,10000,true);
  need_(!read_('레시피유형').some(r=>!r.deleted&&r.id!==n.id&&r.name===n.name),'중복 유형명');
 }
 if(e==='menus'||e==='recipes')need_(['미검증','검증 완료','표준'].includes(n.verification),'검증 상태 확인');
}
function ingredients_(rows,recipe,at){
 need_(rows.length>0&&rows.length<=CFG.MAX_INGREDIENTS,'재료 수 1~80개');const known=read_('레시피재료'),seen=new Set();
 return rows.map((r,index)=>{
  const id=r.id||uid_();need_(typeof id==='string'&&id.length<=80&&!seen.has(id),'재료 ID 중복/오류');seen.add(id);
  need_(!known.some(i=>i.id===id&&i.recipeId!==recipe.id),'다른 레시피 재료 ID 사용 불가');
  const quantity=num_(r.quantity,0,1000000,false),unit=text_(r.unit,4),quantityText=text_(r.quantityText,80);
  if(quantity!==null)need_(['kg','g','L','mL'].includes(unit),'허용 단위: kg/g/L/mL');else need_(quantityText.length>0&&!unit,'수량 없는 재료는 문구만 입력');
  need_(typeof r.required==='boolean','필수/선택 구분 필요');
  return {id,ownerSite:recipe.ownerSite,version:1,updatedAt:at,deleted:false,recipeId:recipe.id,name:text_(r.name,100,true),quantity,unit,quantityText,required:r.required,note:text_(r.note,200),sortOrder:index};
 });
}
function copyRecipe_(a,q,at,changes,events){
 const src=detail_(a,'recipes',q.id),map={};src.ingredients.forEach(i=>map[i.id]=uid_());
 const copyOwner=a.role==='admin'?site_(q.ownerSite||a.ownerSite):a.ownerSite,target=find_('메뉴',q.menuId||src.menuId,false);
 if(!(target.scope==='all'||target.ownerSite===copyOwner))fail_('FORBIDDEN','복사한 레시피는 공통 메뉴 또는 본인 사업장 메뉴에만 연결할 수 있습니다. 연결할 메뉴(menuId)를 지정하세요.');
 const data=pick_(src,FIELDS.recipes);data.menuId=target.id;data.name=text_(q.name||src.name+' (복사)',200,true);data.verification='미검증';data.mainIngredientId=map[src.mainIngredientId]||'';
 const out=saveEntity_(a,{action:'save',entity:'recipes',author:q.author,ownerSite:q.ownerSite,data,ingredients:src.ingredients.map(i=>({...i,id:map[i.id]}))},at,changes,events);
 const parent=changes.find(c=>c.sheet==='레시피'&&c.value.id===out.id);parent.value.copiedFrom=src.id;events[events.length-1].after.copiedFrom=src.id;out.copiedFrom=src.id;return out;
}
function accountSave_(a,q,at,changes,events){
 admin_(a);const d=q.data||{},id=text_(q.id,60,true);need_(/^[A-Za-z0-9_-]+$/.test(id),'계정 ID는 영문/숫자/_/-');const old=read_('사업장계정').find(x=>x.id===id);expected_(old?publicAccount_(old):null,q.expectedVersion);
 need_(['site','admin'].includes(d.role),'계정 역할 확인');need_(typeof d.active==='boolean'&&typeof d.deleted==='boolean','계정 활성/삭제 여부 필요');
 if(old&&old.role==='admin'&&old.active&&!old.deleted&&(d.role!=='admin'||!d.active||d.deleted))need_(read_('사업장계정').some(x=>x.id!==id&&x.role==='admin'&&x.active&&!x.deleted),'마지막 관리자는 비활성/삭제 불가');
 const n={...(old||{}),id,ownerSite:id,siteName:text_(d.siteName,100,true),role:d.role,active:d.active,deleted:d.deleted,version:(old?.version||0)+1,updatedAt:at,authVersion:(old?.authVersion||0)+1,failures:0,lockedUntil:null};
 if(d.password!==undefined||!old){const pw=text_(d.password,256,true);need_(pw.length>=12,'비밀번호 12자 이상');n.salt=uid_()+uid_();n.iterations=CFG.PASSWORD_ITERATIONS;n.passwordHash=password_(pw,n.salt,n.iterations);}
 changes.push({sheet:'사업장계정',value:n});events.push({entity:'accounts',before:old?publicAccount_(old):null,after:publicAccount_(n)});return publicAccount_(n);
}
/** CSV/XLSX parsing and column mapping are STEP 2. Server receives canonical rows only.
 * Row mode: newMenu | measurement | updateMenu; policy: skip | append | update.
 * No implicit overwrite. updateMenu requires explicit id and expectedVersion.
 */
function importPreview_(a,q){
 need_(Array.isArray(q.rows)&&q.rows.length>0&&q.rows.length<=CFG.MAX_IMPORT,'한 묶음 1~50행');
 const owner=a.role==='admin'?site_(q.ownerSite||a.ownerSite):a.ownerSite;
 if(a.role!=='admin'&&q.ownerSite&&q.ownerSite!==owner)fail_('FORBIDDEN','업로드 사업장 변경 불가');
 const seen=new Set();return {rows:q.rows.map((r,i)=>{
 try{need_(['newMenu','measurement','updateMenu'].includes(r.mode),'입력 종류 확인');need_(['skip','append','update'].includes(r.policy),'중복 처리 선택 필요');
  const data=r.data||{},isMenu=r.mode!=='measurement';
  if(r.unit!==undefined)need_(r.unit==='g','인당량 업로드 단위는 g');
  const key=isMenu?'menu|'+String(data.recipeCode||data.name||'').trim():'measurement|'+[data.menuId,data.measuredOn,data.actualG,data.weightBasis].join('|');
  need_(!seen.has(key),'파일 안 중복행: 별도 확인 후 재업로드');seen.add(key);
  const dup=isMenu?read_('메뉴').filter(m=>!m.deleted&&(m.ownerSite===owner||m.scope==='all')&&((data.recipeCode&&m.recipeCode===data.recipeCode)||(!data.recipeCode&&m.name===data.name))):read_('실측기록').filter(m=>!m.deleted&&m.ownerSite===owner&&m.menuId===data.menuId&&m.measuredOn===data.measuredOn&&m.actualG===data.actualG&&m.weightBasis===data.weightBasis);
  if(dup.length&&r.policy==='skip')return {row:i+1,status:'skip',reason:'중복',matches:dup.map(x=>({id:x.id,version:x.version}))};
  need_(!(r.mode==='newMenu'&&dup.length),'중복 메뉴: 기존 메뉴 ID로 실측 추가 또는 기준 수정 선택');
  need_(!(r.mode==='measurement'&&r.policy==='update'),'실측은 새 기록 추가 또는 건너뛰기');
  need_(!(r.mode==='updateMenu'&&r.policy!=='update'),'기준 수정 정책 선택 필요');
  if(r.mode==='updateMenu')need_(typeof r.id==='string'&&r.id.length>0,'기준 수정 대상 ID 필요');
  const action={action:'save',entity:isMenu?'menus':'measurements',id:r.mode==='updateMenu'?r.id:undefined,expectedVersion:r.expectedVersion,ownerSite:owner,author:q.author||'미리보기',data};
  const cs=[],es=[];saveEntity_(a,action,now_(),cs,es);
  return {row:i+1,status:'ready',action};
 }catch(e){return {row:i+1,status:'error',code:e.appCode||'SERVER_ERROR',message:e.appCode?e.message:'미리보기 실패'};}
 })};
}
function importCommit_(a,q,at,changes,events){
 const preview=importPreview_(a,q),result={success:0,excluded:0,errors:0,rows:[]};
 const touched=new Set();preview.rows.forEach(r=>{
  if(r.status==='skip'){result.excluded++;result.rows.push(r);return;}
  if(r.status==='error'){result.errors++;result.rows.push(r);return;}
  const action={...r.action,author:q.author};
  if(action.id&&touched.has(action.id)){result.errors++;result.rows.push({row:r.row,status:'error',message:'같은 기준을 한 묶음에서 두 번 수정할 수 없습니다.'});return;}
  if(action.id)touched.add(action.id);
  const out=saveEntity_(a,action,at,changes,events);result.success++;result.rows.push({row:r.row,status:'saved',id:out.id,version:out.version});
 });return result;
}
function ratio_(menu,measurement,site){
 if(!measurement||measurement.actualG===null||measurement.actualG===undefined)return {ratio:null,label:'미입력'};
 if(menu.weightBasis!==measurement.weightBasis)return {ratio:null,label:'기준 확인 필요'};
 if(!(menu.guideG>0))return {ratio:null,label:'가이드 기준량 확인 필요'};
 const ratio=measurement.actualG/menu.guideG*100;const overrides=JSON.parse(menu.siteTolerancesJson||'{}');const tol=Object.prototype.hasOwnProperty.call(overrides,site)?overrides[site]:menu.tolerancePct;
 return {ratio,label:tol===null||tol===undefined||tol===''?'편차 미설정':Math.abs(ratio-100)<=tol?'허용 범위 내':'허용 편차 초과'};
}
function scale_(recipe,ingredients,target){
 num_(target,0.01,1000000,true);need_(recipe.baseServings>0,'기준 인분 필요');const units={kg:['mass',1000],g:['mass',1],L:['volume',1000],mL:['volume',1]};
 const main=ingredients.find(i=>i.id===recipe.mainIngredientId);return {label:'입력 배합의 비례 환산값',ingredients:ingredients.map(i=>{
  const convertible=i.quantity!==null&&i.quantity!==undefined&&units[i.unit];let pct=null;
  if(convertible&&main&&main.quantity>0&&units[main.unit]&&units[i.unit][0]===units[main.unit][0])pct=i.quantity*units[i.unit][1]/(main.quantity*units[main.unit][1])*100;
  return {...i,scaledQuantity:convertible?i.quantity*target/recipe.baseServings:null,mainRatioPct:pct};
 })};
}
/** Setup functions are editor-only; never exposed through dispatch_.
 * Set SPREADSHEET_ID, BOOTSTRAP_ADMIN_ID, BOOTSTRAP_ADMIN_PASSWORD in Script Properties.
 * Removes bootstrap password immediately after successful setup. No default credential.
 */
function setup(){return locked_(()=>{
 const p=props_(),ss=db_();Object.keys(HEADERS).forEach(name=>{let sh=ss.getSheetByName(name);if(!sh)sh=ss.insertSheet(name);if(sh.getLastRow()===0){sh.getRange(1,1,1,HEADERS[name].length).setValues([HEADERS[name]]);sh.setFrozenRows(1);}else read_(name);});
 if(!p.getProperty('SERVER_SECRET'))p.setProperty('SERVER_SECRET',uid_()+uid_()+uid_());
 if(!p.getProperty('PHOTO_FOLDER_ID'))p.setProperty('PHOTO_FOLDER_ID',driveFolderCreate_()); // private app-created folder, never shared
 if(!read_('사업장계정').length){const id=p.getProperty('BOOTSTRAP_ADMIN_ID'),pw=p.getProperty('BOOTSTRAP_ADMIN_PASSWORD');const cs=[],es=[];accountSave_({role:'admin'},{id,data:{siteName:'시연 관리자',role:'admin',active:true,deleted:false,password:pw}},stamp_(),cs,es);commit_(cs);}
 p.deleteProperty('BOOTSTRAP_ADMIN_PASSWORD');p.deleteProperty('BOOTSTRAP_ADMIN_ID');
 const migration=migrateReceipts_();
 return {initialized:true,...migration};
});}
// Called only by setup() under ScriptLock. Preserves legacy audit rows.
function migrateReceipts_(){
 if(props_().getProperty('RECEIPTS_SCHEMA_VERSION')==='1')return {receiptsMigrated:0};
 const existing=new Set(read_('완료영수증').map(r=>r.id)),changes=[];
 read_('변경이력').filter(r=>r.operation==='receipt'&&r.requestId&&r.actorId).forEach(r=>{
  const id=receiptId_(r.actorId,r.requestId);if(existing.has(id))return;existing.add(id);
  changes.push({sheet:'완료영수증',value:{id,updatedAt:r.updatedAt,ownerSite:r.ownerSite,actorId:r.actorId,requestId:r.requestId,requestHash:r.requestHash,resultJson:r.resultJson}});
 });
 const migrated=changes.length;
 // Increment the reservation clock too, so the next data write is strictly newer.
 const old=rowById_('완료영수증','__watermark__');changes.push({sheet:'완료영수증',value:{...(old||{}),id:'__watermark__',updatedAt:stamp_()}});
 commit_(changes);props_().setProperty('RECEIPTS_SCHEMA_VERSION','1');return {receiptsMigrated:migrated};
}
function deleteRows_(name,rows){
 // Called under ScriptLock. Resolve the ID column once, ignoring stale _row positions.
 need_(['세션','완료영수증','사업장계정','변경이력'].includes(name),'업무 원본 시트의 물리 삭제 금지');
 if(!rows.length)return;
 const sh=db_().getSheetByName(name),protectedEnd=Math.max(1,sh.getFrozenRows()),seen=new Set(),byId=new Map(),last=sh.getLastRow();
 if(last>=2)sh.getRange(2,1,last-1,1).getValues().forEach((r,i)=>{
  if(!r[0])return;need_(!byId.has(r[0]),'시트의 ID가 중복되었습니다. 삭제를 중단합니다.');byId.set(r[0],i+2);
 });
 // Account guards require current role/name/owner, read in one block (no TextFinder).
 const accounts=name==='사업장계정'&&last>=2?sh.getRange(2,2,last-1,HEADERS[name].length-1).getValues():null;
 const selected=rows.map(requested=>{
  need_(requested&&typeof requested.id==='string'&&requested.id&&!requested.id.startsWith('__'),'예약 행 삭제 금지');
  need_(!seen.has(requested.id),'삭제 ID 중복');seen.add(requested.id);
  const row=byId.get(requested.id);need_(Number.isInteger(row),'삭제 대상이 변경되었습니다. 다시 조회하세요.');
  need_(row>protectedEnd,'헤더·고정 행 삭제 금지');
  if(accounts){const current={id:requested.id};HEADERS[name].slice(1).forEach((k,i)=>current[k]=accounts[row-2][i]);need_(isMeasureAccount_(current),'일반 계정 물리 삭제 금지');}
  return row;
 });
 // Sheets cannot delete every non-frozen physical row. Preserve a blank row before deletion.
 const maxRows=sh.getMaxRows();
 if(maxRows-selected.length<=sh.getFrozenRows()){sh.insertRowsAfter(maxRows,1);SpreadsheetApp.flush();}
 Sheets.Spreadsheets.batchUpdate({requests:selected.sort((a,b)=>b-a).map(row=>({deleteDimension:{range:{sheetId:sh.getSheetId(),dimension:'ROWS',startIndex:row-1,endIndex:row}}}))},ssId_());
}
function cleanupLocked_(operation,fn){
 const waiting=Date.now();return locked_(()=>{
  const entered=Date.now();let result,errorCode;
  try{result={...fn(entered),operation,lockWaitMs:entered-waiting};return result;}
  catch(e){errorCode=e.appCode||'SERVER_ERROR';throw e;}
  finally{const lockHeldMs=Date.now()-entered;if(result)result.lockHeldMs=lockHeldMs;console.log(JSON.stringify(result||{operation,ok:false,errorCode,lockWaitMs:entered-waiting,lockHeldMs}));}
 });
}
function isMeasureAccount_(a){return /^MEASURE_[a-f0-9]{32}$/.test(a.id)&&a.ownerSite===a.id&&a.role==='site'&&a.siteName==='[임시] 로그인 성능 측정';}
/** Editor/time-trigger only. Keep watermark and records whose completion cannot be proved. */
function cleanupReceipts(){return cleanupLocked_('cleanupReceipts',started=>{
 const cutoff=new Date(Date.now()-CFG.RECEIPT_RETENTION_DAYS*86400000).toISOString(),property='RECEIPT_CLEANUP_CURSOR';
 const cursor=props_().getProperty(property)||'',key=r=>r.updatedAt+'|'+r.id;
 const aged=read_('완료영수증').filter(r=>!r.id.startsWith('__')&&r.updatedAt&&r.updatedAt<=cutoff&&key(r)>cursor).sort((a,b)=>key(a)<key(b)?-1:key(a)>key(b)?1:0);
 const eligible=[];let inspected=0,protectedWithoutAudit=0,last=cursor,stopReason='end';
 for(const r of aged){
  if(Date.now()-started>=CFG.CLEANUP_BUDGET_MS){stopReason='time-budget';break;}
  if(inspected>=CFG.CLEANUP_SCAN_LIMIT){stopReason='scan-limit';break;}
  if(eligible.length>=CFG.SESSION_CLEANUP_BATCH){stopReason='batch-limit';break;}
  if(r.actorId&&r.requestId&&completedRequest_(r.actorId,r.requestId))eligible.push(r);else protectedWithoutAudit++;
  inspected++;last=key(r); // Protected entries also advance the durable cursor.
 }
 deleteRows_('완료영수증',eligible);
 const finished=inspected===aged.length;
 if(finished)props_().deleteProperty(property);else if(inspected)props_().setProperty(property,last);
 return {deleted:eligible.length,inspected,protectedWithoutAudit,remainingToCheck:aged.length-inspected,cutoff,stopReason:finished?'end':stopReason,cursor:finished?null:last};
});}
/** Only generated MEASURE accounts older than 24h, with no owned business data. */
function cleanupMeasureAccounts(){return cleanupLocked_('cleanupMeasureAccounts',()=>{
 const cutoff=new Date(Date.now()-CFG.MEASURE_STALE_HOURS*3600000).toISOString();
 const candidates=read_('사업장계정').filter(a=>isMeasureAccount_(a)&&a.updatedAt&&a.updatedAt<=cutoff);
 const used=new Set(['메뉴','실측기록','레시피','레시피재료','레시피유형'].flatMap(s=>read_(s).map(r=>r.ownerSite)));
 const safe=candidates.filter(a=>!used.has(a.id)),eligible=safe.slice(0,CFG.SESSION_CLEANUP_BATCH),ids=new Set(eligible.map(a=>a.id));
 const sessions=read_('세션').filter(s=>ids.has(s.accountId)),sessionBatch=sessions.slice(0,CFG.SESSION_CLEANUP_BATCH);
 deleteRows_('세션',sessionBatch);
 const pending=new Set(sessions.slice(sessionBatch.length).map(s=>s.accountId)),ready=eligible.filter(a=>!pending.has(a.id)).slice(0,CFG.SESSION_CLEANUP_BATCH-sessionBatch.length);
 deleteRows_('사업장계정',ready);
 return {deletedAccounts:ready.length,deletedSessions:sessionBatch.length,protectedWithData:candidates.length-safe.length,remainingEligible:safe.length-ready.length,cutoff};
});}
/** Editor/time-trigger only; not exposed by dispatch_. Revoked/expired sessions only. */
function cleanupSessions(){return cleanupLocked_('cleanupSessions',()=>{
 const current=now_(),all=read_('세션'),expired=all.filter(s=>s.revoked||(s.expiresAt&&s.expiresAt<=current));
 const batch=expired.slice(0,CFG.SESSION_CLEANUP_BATCH);deleteRows_('세션',batch);
 return {deleted:batch.length,remainingEligible:expired.length-batch.length,checkedAt:current};
});}
/** GAS editor-only end-to-end login measurement; random temporary credential stays in memory.
 * Script Property MEASURE_LOGIN_ITERATIONS overrides benchmark rounds only (NOT live accounts).
 * One sample per execution; repeat >=5 times. No credential/token/account ID is logged.
 */
function measureLogin(){
 const configured=props_().getProperty('MEASURE_LOGIN_ITERATIONS'),iterations=configured?Number(configured):CFG.PASSWORD_ITERATIONS;
 need_(Number.isInteger(iterations)&&iterations>=10000&&iterations<=2000000,'측정 반복 횟수는 10,000~2,000,000 정수');
 const id='MEASURE_'+uid_().replace(/-/g,''),pw=uid_()+uid_(),salt=uid_()+uid_();
 // Fixture construction is deliberately excluded from measured login time.
 const passwordHash=password_(pw,salt,iterations),createdAt=now_();
 const account={id,ownerSite:id,version:1,updatedAt:createdAt,deleted:false,siteName:'[임시] 로그인 성능 측정',role:'site',salt,passwordHash,iterations,active:true,failures:0,lockedUntil:null,authVersion:1};
 const timing={iterations};let result;
 try{
  locked_(()=>commit_([{sheet:'사업장계정',value:account}]));
  login_({siteId:id,password:pw},timing);
  result={runtime:'Google Apps Script V8',measuredAt:now_(),...timing,includesBrowserNetwork:false};
 }finally{
  // Cleanup also runs after a login error. Re-read row positions inside the lock.
  locked_(()=>{deleteRows_('세션',read_('세션').filter(s=>s.accountId===id));const a=rowById_('사업장계정',id);if(a)deleteRows_('사업장계정',[a]);});
 }
 console.log(JSON.stringify(result));return result;
}
function seedDemo(){return locked_(()=>{
 need_(props_().getProperty('ALLOW_DEMO_SEED')==='YES','ALLOW_DEMO_SEED=YES 설정 필요');need_(read_('메뉴').length===0&&read_('레시피').length===0,'비어 있는 시연 저장소에서만 실행 가능');
 const a=read_('사업장계정').find(x=>x.role==='admin'&&x.active&&!x.deleted);need_(a,'관리자 초기화 필요');const at=stamp_(),cs=[],events=[];
 ['고추장류','간장류','소스류','육수류','기타'].forEach((name,i)=>cs.push({sheet:'레시피유형',value:{id:'demo-type-'+i,ownerSite:a.id,version:1,updatedAt:at,deleted:false,name,sortOrder:i,author:'시연 생성'}}));
 for(let i=0;i<5000;i++)cs.push({sheet:'메뉴',value:{id:'demo-menu-'+String(i).padStart(5,'0'),ownerSite:a.id,version:1,updatedAt:at,deleted:false,name:'[가상] '+['돈육고추장볶음','닭간장조림','두부조림','버섯볶음','맑은채소국'][i%5]+' '+(i+1),recipeCode:'DEMO-'+String(i).padStart(5,'0'),ingredientCode:'VIRTUAL-'+i%100,guideG:80+i%120,weightBasis:'배식',yieldPct:null,tolerancePct:null,siteTolerancesJson:'{}',allergens:'시연: 미확인',scope:'all',verification:'미검증',author:'시연 생성'}});
 const r={id:'demo-recipe-1',ownerSite:a.id,version:1,updatedAt:at,deleted:false,menuId:'demo-menu-00000',name:'[가상] 돈육고추장',typeId:'demo-type-0',baseServings:1000,container:'6인치 2바트 (용기 표기 예시)',servingSalinity:null,potSalinity:null,notes:'기준 1,000인분은 계산 시연용 임의 가정. 맛·염도·용기 수용량 미검증.',mainIngredientId:'demo-ingredient-0',verification:'미검증',author:'시연 생성',copiedFrom:''};cs.push({sheet:'레시피',value:r});
 [['고추장',14,'kg'],['고운고춧가루',3,'kg'],['설탕',1.5,'kg'],['물엿',4.5,'kg'],['다진마늘',1,'kg'],['진간장',4,'L'],['물',4,'L'],['후추',null,'']].forEach((v,i)=>cs.push({sheet:'레시피재료',value:{id:'demo-ingredient-'+i,ownerSite:a.id,version:1,updatedAt:at,deleted:false,recipeId:r.id,name:v[0],quantity:v[1],unit:v[2],quantityText:i===7?'조금':'',required:i!==7,note:'시연',sortOrder:i}}));
 cs.push({sheet:'변경이력',value:{id:at+'|'+uid_(),updatedAt:at,ownerSite:a.id,actorId:a.id,author:'시연 생성',entity:'seed',entityId:'demo',operation:'seedDemo',afterJson:JSON.stringify({menus:5000,recipes:1})}});
 // Group appends per sheet to stay below request count/overhead limits; still one atomic call.
 const grouped={};cs.forEach(c=>(grouped[c.sheet]||(grouped[c.sheet]=[])).push(cells_(c.sheet,c.value)));
 const mark=rowById_('완료영수증','__watermark__');need_(mark,'먼저 setup() 실행 필요');
 const requests=Object.keys(grouped).map(s=>({appendCells:{sheetId:db_().getSheetByName(s).getSheetId(),rows:grouped[s],fields:'userEnteredValue'}}));
 requests.push({updateCells:{start:{sheetId:db_().getSheetByName('완료영수증').getSheetId(),rowIndex:mark._row-1,columnIndex:0},rows:[cells_('완료영수증',{...mark,updatedAt:at})],fields:'userEnteredValue'}});
 Sheets.Spreadsheets.batchUpdate({requests},ssId_());
 props_().deleteProperty('ALLOW_DEMO_SEED');return {menus:5000,recipes:1,demo:true};
});}

/** ================= v1.4: photos (Drive) =================
 * Order of operations for photoUpload (see photoUpload_):
 *   1) lock-free: auth, replay check, payload + magic-byte validation, permission/limit pre-check
 *   2) lock-free: create Drive files (slow I/O never holds ScriptLock)
 *   3) under ScriptLock: re-auth, re-check permission/limits/replay, ONE Sheets batch = photo row + audit + receipt
 *   4) any failure -> Drive files removed; if the commit actually applied (ambiguous transport error) files are KEPT.
 * Required OAuth scopes (UNVERIFIED on live GAS - run photoSelfTest() after authorizing):
 *   spreadsheets, drive.file (Advanced Drive v3 create/delete/list of app-created files),
 *   script.external_request (UrlFetchApp + ScriptApp.getOAuthToken to read file bytes, because DriveApp would
 *   need the broad 'drive' scope). Never replace these by the broad 'drive' scope without reporting it.
 */
function folderId_(){const id=props_().getProperty('PHOTO_FOLDER_ID');need_(id,'setup()으로 사진 폴더를 먼저 만드세요.');return id;}
function driveFolderCreate_(){return Drive.Files.create({name:'인당량가이드-사진(비공개)',mimeType:'application/vnd.google-apps.folder'},null,{fields:'id'}).id;}
function driveCreate_(name,mime,bytes){return Drive.Files.create({name,mimeType:mime,parents:[folderId_()]},Utilities.newBlob(bytes,mime,name),{fields:'id'}).id;}
function driveRemove_(id){if(!id)return true;try{Drive.Files.remove(id);return true;}catch(e){if(/not found|404/i.test(String(e&&e.message)))return true;console.log(JSON.stringify({operation:'driveRemove',ok:false}));return false;}}
function driveRead_(id){const r=UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(id)+'?alt=media',{headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()},muteHttpExceptions:true});if(r.getResponseCode()!==200)fail_('NOT_FOUND','사진 파일을 읽을 수 없습니다.');return r.getContent();}
function driveList_(){const out=[];let token;do{const page=Drive.Files.list({q:"'"+folderId_()+"' in parents and trashed=false",fields:'nextPageToken,files(id,createdTime)',pageSize:200,pageToken:token});(page.files||[]).forEach(f=>out.push(f));token=page.nextPageToken;}while(token&&out.length<5000);return out;}
const PHOTO_EXT={'image/jpeg':'.jpg','image/png':'.png','image/webp':'.webp'};
function sniff_(bytes){const b=i=>bytes[i]&255;
 if(bytes.length>=3&&b(0)===0xFF&&b(1)===0xD8&&b(2)===0xFF)return 'image/jpeg';
 if(bytes.length>=8&&[0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A].every((v,i)=>b(i)===v))return 'image/png';
 if(bytes.length>=12&&b(0)===0x52&&b(1)===0x49&&b(2)===0x46&&b(3)===0x46&&b(8)===0x57&&b(9)===0x45&&b(10)===0x42&&b(11)===0x50)return 'image/webp';
 return null;}
function photoBytes_(b64,max,label){
 need_(typeof b64==='string'&&b64.length>0&&b64.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(b64),label+' 형식 오류(base64)');
 need_(b64.length<=Math.ceil(max/3)*4,label+' 크기 초과(최대 '+max+'바이트)');
 const bytes=Utilities.base64Decode(b64);need_(bytes.length>0&&bytes.length<=max,label+' 크기 초과(최대 '+max+'바이트)');
 const mime=sniff_(bytes);need_(mime,label+' 형식은 JPEG/PNG/WebP만 허용됩니다.');return {bytes,mime};
}
function photoDate_(v){if(v===undefined||v===null||v==='')return '';need_(typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!isNaN(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v,'촬영일 YYYY-MM-DD 확인');return v;}
function photoPublic_(r){return pick_(r,[...META,'menuId','measurementId','kind','caption','takenAt','author']);}
function livePhotos_(field,value,kind){return read_('사진').filter(p=>!p.deleted&&p.kind===kind&&p[field]===value).length;}
/** Permission + limits. Runs once lock-free (avoid pointless uploads) and AGAIN under the lock (authoritative). */
function photoTarget_(a,q){
 need_(['STANDARD','MEASURED'].includes(q.kind),'사진 종류 확인');
 if(q.kind==='STANDARD'){
  admin_(a);const m=find_('메뉴',text_(q.menuId,80,true),false);need_(m.scope==='all','기준 사진은 공통 메뉴에만 등록할 수 있습니다.');
  need_(livePhotos_('menuId',m.id,'STANDARD')<CFG.MAX_STANDARD_PHOTOS,'메뉴당 기준 사진은 최대 '+CFG.MAX_STANDARD_PHOTOS+'장입니다.');
  return {ownerSite:a.ownerSite,menuId:m.id,measurementId:''};
 }
 const ms=find_('실측기록',text_(q.measurementId,80,true),false);
 if(a.role!=='admin'&&ms.ownerSite!==a.ownerSite)fail_('FORBIDDEN','본인 사업장 실측에만 사진을 올릴 수 있습니다.');
 need_(livePhotos_('measurementId',ms.id,'MEASURED')<CFG.MAX_MEASURED_PHOTOS,'실측 기록당 사진은 최대 '+CFG.MAX_MEASURED_PHOTOS+'장입니다.');
 return {ownerSite:ms.ownerSite,menuId:ms.menuId,measurementId:ms.id};
}
function photoDiscard_(files){[files.fileId,files.thumbFileId].forEach(id=>{if(id)driveRemove_(id);});}
function photoUpload_(q){
 need_(typeof q.requestId==='string'&&/^[A-Za-z0-9_-]{16,100}$/.test(q.requestId),'고유 requestId 필요');
 const a0=auth_(q.token),hash=requestHash_(q),rid=receiptId_(a0.id,q.requestId);
 const early=rowById_('완료영수증',rid);
 if(early){if(early.requestHash!==hash)fail_('REQUEST_REUSED','다른 내용에 같은 requestId를 사용할 수 없습니다.');return JSON.parse(early.resultJson);}
 text_(q.author,60,true);const caption=text_(q.caption,200),takenAt=photoDate_(q.takenAt);
 const original=photoBytes_(q.data,CFG.PHOTO_MAX_BYTES,'원본'),thumb=photoBytes_(q.thumb,CFG.THUMB_MAX_BYTES,'썸네일');
 photoTarget_(a0,q);
 const files={},ctx={committed:false,files,prepared:{caption,takenAt}};
 try{
  files.fileId=driveCreate_('photo-'+uid_()+PHOTO_EXT[original.mime],original.mime,original.bytes);   // OUTSIDE the lock
  files.thumbFileId=driveCreate_('thumb-'+uid_()+PHOTO_EXT[thumb.mime],thumb.mime,thumb.bytes);       // OUTSIDE the lock
  const out=locked_(()=>{const context={},a=auth_(q.token,context);return mutate_(a,q,ctx);});
  if(!ctx.committed)photoDiscard_(files); // replay answered from a receipt: our fresh files are surplus
  return out;
 }catch(e){
  // The batch may have applied even though the call threw (transport error after commit). Never delete live files.
  cacheDrop_();let applied=false,done=null;
  try{applied=Boolean(files.fileId)&&read_('사진').some(p=>p.fileId===files.fileId);done=applied?rowById_('완료영수증',rid):null;}catch(_){applied=true;} // unknown -> keep files, orphan sweep decides later
  if(applied){if(done&&done.requestHash===hash)return JSON.parse(done.resultJson);throw e;}
  photoDiscard_(files);throw e;
 }
}
/** Runs under ScriptLock via mutate_. Uses files created before the lock; only metadata/rows are written here. */
function photoSave_(a,q,ctx,at,changes,events){
 need_(ctx&&ctx.files&&ctx.files.fileId&&ctx.files.thumbFileId&&ctx.prepared,'사진 업로드는 photoUpload 경로로만 가능합니다.');
 const t=photoTarget_(a,q); // fresh data (cache dropped on lock entry)
 const row={id:uid_(),ownerSite:t.ownerSite,version:1,updatedAt:at,deleted:false,menuId:t.menuId,measurementId:t.measurementId,kind:q.kind,fileId:ctx.files.fileId,thumbFileId:ctx.files.thumbFileId,caption:ctx.prepared.caption,takenAt:ctx.prepared.takenAt,deletedAt:'',author:q.author};
 changes.push({sheet:'사진',value:row});events.push({entity:'photos',before:null,after:photoPublic_(row)});return photoPublic_(row);
}
function photoToggle_(a,q,at,changes,events){
 const old=find_('사진',text_(q.id,80,true),true);
 if(a.role!=='admin'&&old.ownerSite!==a.ownerSite)fail_('FORBIDDEN','본인 사업장 사진만 변경할 수 있습니다.');
 if(old.kind==='STANDARD')admin_(a);
 if(old.version!==q.expectedVersion)fail_('CONFLICT','다른 사용자가 먼저 수정했습니다. 최신 자료를 확인하세요.',{current:photoPublic_(old)}); // never echo Drive file IDs
 const del=q.action==='photoDelete';need_(del!==Boolean(old.deleted),'삭제 상태 확인');
 if(!del){
  need_(old.fileId&&old.thumbFileId,'보관기간이 지나 파일이 정리되어 복원할 수 없습니다.');
  if(old.kind==='STANDARD')need_(livePhotos_('menuId',old.menuId,'STANDARD')<CFG.MAX_STANDARD_PHOTOS,'메뉴당 기준 사진 한도 초과');
  else need_(livePhotos_('measurementId',old.measurementId,'MEASURED')<CFG.MAX_MEASURED_PHOTOS,'실측 기록당 사진 한도 초과');
 }
 const next={...old,deleted:del,deletedAt:del?at:'',version:old.version+1,updatedAt:at};
 changes.push({sheet:'사진',value:next});events.push({entity:'photos',before:photoPublic_(old),after:photoPublic_(next)});return photoPublic_(next);
}
function photoGet_(a,q){
 const p=find_('사진',text_(q.id,80,true),true),variant=q.variant||'thumb';
 if(p.deleted&&a.role!=='admin')fail_('NOT_FOUND','자료를 찾을 수 없습니다.');
 if(!visible_(a,'photos',p))fail_('FORBIDDEN','열람 권한이 없습니다.');
 need_(['thumb','original'].includes(variant),'사진 변형 확인');
 const fileId=variant==='original'?p.fileId:p.thumbFileId;need_(fileId,'보관기간이 지나 파일이 정리되었습니다.');
 const bytes=driveRead_(fileId),mime=sniff_(bytes);need_(mime,'파일 형식 확인');
 return {id:p.id,variant,mime,version:p.version,dataBase64:Utilities.base64Encode(bytes)};
}
function photoList_(a,q){const menuId=text_(q.menuId,80,true);return read_('사진').filter(p=>p.menuId===menuId&&!p.deleted&&visible_(a,'photos',p)).map(photoPublic_);}
function accountUnlock_(a,q,at,changes,events){
 admin_(a);const id=text_(q.id,60,true),old=rowById_('사업장계정',id);need_(old&&!old.deleted,'계정을 찾을 수 없습니다.');
 // authVersion is NOT changed: sessions that are already valid stay valid. Only failure counter and lock are cleared.
 const n={...old,failures:0,lockedUntil:null,version:old.version+1,updatedAt:at};
 changes.push({sheet:'사업장계정',value:n});
 events.push({entity:'accounts',operation:'unlock',before:{id,failures:old.failures,lockedUntil:old.lockedUntil},after:{id,ownerSite:old.ownerSite,failures:0,lockedUntil:null}});return publicAccount_(n);
}
/** Editor/time-trigger. Phase A (short lock): claim rows by blanking file IDs. Phase B (no lock): delete Drive files.
 * Crash between A and B only leaves unreferenced files, which the orphan sweep removes after a grace period.
 * A restore can never race a file delete: restore requires fileId, which phase A already blanked. */
function cleanupPhotos(){
 const claimed=[];let stats={};
 cleanupLocked_('cleanupPhotos',()=>{
  const cutoff=new Date(Date.now()-CFG.PHOTO_RETENTION_DAYS*86400000).toISOString(),at=stamp_();
  const rows=read_('사진').filter(p=>p.deleted&&p.fileId&&p.deletedAt&&p.deletedAt<=cutoff).slice(0,CFG.PHOTO_CLEANUP_BATCH);
  commit_(rows.map(p=>({sheet:'사진',value:{...p,fileId:'',thumbFileId:'',version:p.version+1,updatedAt:at}})));
  rows.forEach(p=>claimed.push(p.fileId,p.thumbFileId));
  stats={purgedRows:rows.length,cutoff};return stats;
 });
 let removed=0,failed=0;
 claimed.forEach(id=>{if(driveRemove_(id))removed++;else failed++;});
 const referenced=new Set(read_('사진').flatMap(p=>[p.fileId,p.thumbFileId]).filter(Boolean)),graceCutoff=new Date(Date.now()-CFG.PHOTO_ORPHAN_GRACE_MINUTES*60000).toISOString();
 const orphans=driveList_().filter(f=>!referenced.has(f.id)&&f.createdTime&&f.createdTime<=graceCutoff).slice(0,CFG.PHOTO_CLEANUP_BATCH);
 orphans.forEach(f=>{if(driveRemove_(f.id))removed++;else failed++;});
 const result={operation:'cleanupPhotos',...stats,removedFiles:removed,failedFiles:failed,orphanFiles:orphans.length};console.log(JSON.stringify(result));return result;
}
/** Editor only. Verifies the real OAuth scopes + Drive round trip with a 1x1 PNG, then removes it. */
function photoSelfTest(){
 const png=Utilities.base64Decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==');
 let id=null;try{id=driveCreate_('selftest.png','image/png',png);const back=driveRead_(id);need_(sniff_(back)==='image/png','읽기 검증 실패');return {ok:true,scopes:ScriptApp.getOAuthToken()?'token-ok':'no-token',bytes:back.length};}
 finally{driveRemove_(id);}
}
/** Editor/time-trigger (weekly). Copy -> verify -> delete. Source rows are deleted ONLY after the archive is verified.
 * requestIds issued before HISTORY_ARCHIVED_UNTIL are rejected (REQUEST_EXPIRED) because their completion can no longer be proven. */
function archiveHistory(){
 const cutoff=new Date(Date.now()-CFG.HISTORY_RETAIN_DAYS*86400000).toISOString(),p=props_();
 const rows=read_('변경이력').filter(r=>r.updatedAt&&r.updatedAt<=cutoff).sort((x,y)=>x.id<y.id?-1:x.id>y.id?1:0).slice(0,CFG.HISTORY_ARCHIVE_BATCH);
 if(!rows.length){const none={operation:'archiveHistory',archived:0,cutoff};console.log(JSON.stringify(none));return none;}
 let archiveId=p.getProperty('ARCHIVE_SPREADSHEET_ID');
 if(!archiveId){archiveId=Sheets.Spreadsheets.create({properties:{title:'인당량가이드-변경이력보관'},sheets:[{properties:{title:'변경이력보관'}}]}).spreadsheetId;p.setProperty('ARCHIVE_SPREADSHEET_ID',archiveId);}
 const arc=SpreadsheetApp.openById(archiveId).getSheetByName('변경이력보관');need_(arc,'보관 시트 확인');
 if(arc.getLastRow()===0)arc.getRange(1,1,1,HEADERS['변경이력'].length).setValues([HEADERS['변경이력']]);
 const have=new Set(arc.getLastRow()>1?arc.getRange(2,1,arc.getLastRow()-1,1).getValues().map(r=>r[0]):[]),fresh=rows.filter(r=>!have.has(r.id));
 if(fresh.length)Sheets.Spreadsheets.batchUpdate({requests:[{appendCells:{sheetId:arc.getSheetId(),rows:fresh.map(r=>cells_('변경이력',r)),fields:'userEnteredValue'}}]},archiveId);
 SpreadsheetApp.flush();const lastRow=arc.getLastRow(),after=new Set(lastRow>1?arc.getRange(2,1,lastRow-1,1).getValues().map(r=>r[0]):[]);
 need_(rows.every(r=>after.has(r.id)),'보관 사본 검증 실패: 원본 삭제를 중단합니다.');
 return cleanupLocked_('archiveHistory',()=>{
  deleteRows_('변경이력',rows);
  const until=rows[rows.length-1].updatedAt,old=p.getProperty('HISTORY_ARCHIVED_UNTIL');
  p.setProperty('HISTORY_ARCHIVED_UNTIL',old&&old>until?old:until);
  return {archived:rows.length,cutoff,archivedUntil:until};
 });
}
function ssId_(){return db_().getId();}
/** Pure JS SHA-256/HMAC/PBKDF2 avoids 600,000 remote Utilities calls.
 * Verified against Node crypto vectors in the bundled test. 32-byte derived key.
 */
const K256=[0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
function utf8_(s){return Array.from(unescape(encodeURIComponent(s)),c=>c.charCodeAt(0));}
function hex_(bytes){return bytes.map(b=>(b&255).toString(16).padStart(2,'0')).join('');}
function sha_(input){
 const b=input.slice(),len=b.length*8;b.push(128);while(b.length%64!==56)b.push(0);for(let j=7;j>=0;j--)b.push(j>=4?0:(len>>>j*8)&255);
 const h=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19],w=new Array(64),rr=(x,n)=>(x>>>n)|(x<<(32-n));
 for(let off=0;off<b.length;off+=64){for(let i=0;i<16;i++)w[i]=(b[off+i*4]<<24)|(b[off+i*4+1]<<16)|(b[off+i*4+2]<<8)|b[off+i*4+3];for(let i=16;i<64;i++){const x=w[i-15],y=w[i-2];w[i]=((rr(x,7)^rr(x,18)^(x>>>3))+w[i-16]+(rr(y,17)^rr(y,19)^(y>>>10))+w[i-7])|0;}
 let [a,c,d,e,f,g,j,k]=h;for(let i=0;i<64;i++){const t1=(k+(rr(f,6)^rr(f,11)^rr(f,25))+((f&g)^(~f&j))+K256[i]+w[i])|0,t2=((rr(a,2)^rr(a,13)^rr(a,22))+((a&c)^(a&d)^(c&d)))|0;k=j;j=g;g=f;f=(e+t1)|0;e=d;d=c;c=a;a=(t1+t2)|0;}[a,c,d,e,f,g,j,k].forEach((v,i)=>h[i]=(h[i]+v)|0);
 }const out=[];h.forEach(v=>{for(let i=3;i>=0;i--)out.push((v>>>i*8)&255);});return out;
}
function hmac_(key,msg){if(key.length>64)key=sha_(key);const i=[],o=[];for(let n=0;n<64;n++){i.push((key[n]||0)^54);o.push((key[n]||0)^92);}return sha_(o.concat(sha_(i.concat(msg))));}
function pbkdf2_(password,salt,iterations){let u=hmac_(password,salt.concat([0,0,0,1])),out=u.slice();for(let n=1;n<iterations;n++){u=hmac_(password,u);for(let i=0;i<32;i++)out[i]^=u[i];}return hex_(out);}
function password_(password,salt,iterations){return pbkdf2_(utf8_(password),utf8_(salt),iterations);}
function equal_(a,b){if(typeof a!=='string'||typeof b!=='string')return false;let d=a.length^b.length;for(let i=0;i<Math.max(a.length,b.length);i++)d|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);return d===0;}
