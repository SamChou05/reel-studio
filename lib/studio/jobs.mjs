import {allRows,db,clock,get,need,list,commit,changed,make,text,bucket,requireThat,uid,newJob,sendNotice} from './store.mjs';
import {buildDraft,publishingIdentity} from './library.mjs';
import {recommend} from './match.mjs';
const leaseLength=90000;
function runnerURL(raw){
  if(!raw)return '';try{const u=new URL(raw);if(u.protocol!=='https:'&&!(u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname)))return '';if(u.username||u.password||u.pathname!=='/connect/instagram'||u.search||u.hash)return '';return u.href}catch{return ''}
}
async function markWorker(input,pairHash){
  const old=await get('worker-connection','setting');
  const publishingAccounts=(Array.isArray(input.publishingAccounts)?input.publishingAccounts:[]).slice(0,500).filter(a=>a && typeof a==='object').map(a=>({platform:text(a.platform,20),handle:text(a.handle,100),externalId:text(a.externalId,100)}));
  const report={messaging:!!input.messaging,publishingAccounts,instagramConnectUrl:runnerURL(input.instagramConnectUrl),pairHash};
  if(old && old.data.seen>clock()-20000 && Object.keys(report).every(k=>JSON.stringify(report[k])===JSON.stringify(old.data[k])))return;
  const fields={id:'worker-connection',...report,seen:clock()};
  await commit(old?changed(old,fields):make('setting',fields));
}
export async function claim(input,pairHash){
  await markWorker(input,pairHash);
  // Fetch only jobs eligible to execute; two simultaneous workers race in commit(), never at the provider.
  const records=await allRows("SELECT * FROM studio_records WHERE kind='job' AND (state='queued' OR (state='running' AND updated < ?)) AND (json_extract(value,'$.type')!='notify' OR ?=1) ORDER BY updated, id LIMIT 5",[clock()-leaseLength,Number(!!input.messaging)]);
  for(const row of records){
    const j=row.data;
    if(j.status==='running'&&j.until>clock())continue;
    const ref=await need(j.refId,'reference'),draft=j.draftId?await need(j.draftId,'draft'):null;
    if(j.type==='notify' && ((j.refStatus && ref.data.status!==j.refStatus) || (j.expectedMedia && draft?.data.mediaId!==j.expectedMedia))){
      await commit(changed(row,{status:'done',lease:null}));continue;
    }
    if(j.status==='running' && j.type==='publish'){
      await commit(changed(row,{status:'failed',lease:null}),changed(draft,{status:'publish_failed',uncertain:true,message:'Publishing was interrupted. Check your Instagram profile before sharing this video again.'}));continue;
    }
    if(j.type==='publish'){
      if(!j.publishTarget){
        await commit(changed(row,{status:'failed',lease:null}),changed(draft,{status:'publish_failed',uncertain:false,message:'Review your connected Instagram account and approve this draft again.'}));
        continue;
      }
      if(!publishingIdentity(j.publishTarget,{online:true,publishingAccounts:Array.isArray(input.publishingAccounts)?input.publishingAccounts.filter(a=>a && typeof a==='object'):[]}))continue;
    }
    if(j.attempts>=4){
      const updates=[changed(row,{status:'failed',lease:null})];
      if(j.type==='render'&&draft)updates.push(changed(draft,{status:'failed',message:'Interrupted render. You can retry it.'}));
      if(j.type==='analyze')updates.push(changed(ref,{status:'needs_source',message:'Reference processing was interrupted. Add a brief or clip to retry.'}));
      await commit(...updates);continue;
    }
    const lease=uid('lease'),until=clock()+leaseLength;
    const updates=[changed(row,{status:'running',lease,until,attempts:j.attempts+1})];
    if(j.type==='render' && draft?.data.status!=='rendering')updates.push(changed(draft,{status:'rendering',message:'Creating your video draft.'}));
    await commit(...updates);
    const a=ref.data.accountId?await get(ref.data.accountId,'account'):null;
    const accounts=j.type==='analyze'&&!a?(await list('account')).map(x=>x.data):[];
    return {job:{id:row.id,type:j.type,lease,ref:ref.data,account:j.type==='publish'?{...a?.data,...j.publishTarget}:a?.data||null,draft:draft?{...draft.data,revision:draft.version}:null,analysis:ref.data.analysis||null,accounts,notice:j.notice||''}};
  }
  return {job:null};
}
async function leased(id,lease){
  const row=await need(id,'job');
  requireThat(lease && row.data.lease===lease && row.data.status==='running' && row.data.until>clock(),409,'This job lease has expired.');
  return row;
}
export async function heartbeat(id,lease){
  const j=await leased(id,lease),now=clock();
  await commit(changed(j,{until:now+leaseLength}));
  // Update only the timestamp. Another /claim may have supplied newer capabilities.
  await db().prepare("UPDATE studio_records SET value=json_set(value,'$.seen',?),updated=?,version=version+1 WHERE id='worker-connection' AND CAST(json_extract(value,'$.seen') AS INTEGER)>0 AND CAST(json_extract(value,'$.seen') AS INTEGER)<?").bind(now,now,now-20000).run();
  return {ok:true};
}
export async function upload(id,request){
  const j=await leased(id,request.headers.get('x-job-lease'));
  requireThat(j.data.type==='render',403,'Only a render can upload a draft.');
  const size=Number(request.headers.get('content-length'));
  requireThat(size>0 && size<=32*1024*1024 && request.headers.get('content-type')?.split(';')[0]==='video/mp4',400,'Upload an MP4 up to 32 MB with its file length.');
  // Per-lease IDs prevent a late, superseded render from replacing the current asset.
  const mediaId=j.id+'_'+j.data.lease+'.mp4';
  await bucket().put(mediaId,request.body,{httpMetadata:{contentType:'video/mp4'}});
  return {mediaId};
}
export async function finish(id,body){
  const j=await leased(id,body.lease),job=j.data,ref=await need(job.refId,'reference');
  const draft=job.draftId?await need(job.draftId,'draft'):null;
  const problem=text(body.error,650);
  const updates=[changed(j,{status:problem?'failed':'done',lease:null,until:0})];
  if(job.type==='analyze'){
    const raw=body.analysis||{},analysis={summary:text(raw.summary,7000),keywords:Array.isArray(raw.keywords)?raw.keywords.slice(0,30).map(w=>text(w,80)):[],sourceAvailable:!!raw.sourceAvailable,mode:text(raw.mode,60)};
    if(body.needsSource||problem){
      const message=problem||'I could not inspect this reference. Reply with a screen recording or describe the hook, pacing, and ending.';
      updates.push(changed(ref,{status:'needs_source',message,analysis}),...sendNotice(ref.data,null,message,{refStatus:'needs_source'}));
    }else if(ref.data.accountId){
      const account=await need(ref.data.accountId,'account');
      updates.push(changed(ref,{status:'assigned',message:'Assigned to '+account.data.name+'.',analysis}),...buildDraft(ref.data,account.data));
    }else{
      const accounts=(await list('account')).map(a=>a.data);
      const suggestion=recommend(ref.data,analysis,accounts,body.suggestion);
      updates.push(changed(ref,{status:'needs_review',message:suggestion.reason,suggestion,analysis}),...sendNotice(ref.data,null,'Suggested '+(suggestion.accountId?'account':'new profile')+': '+suggestion.name+'. '+suggestion.reason+' Open the reference to choose.',{refStatus:'needs_review'}));
    }
  } else if(job.type==='render'){
    if(problem||body.needsSource){
      const message=problem||'The source needs a clip or creative brief.';
      updates.push(changed(draft,{status:'failed',message}),...sendNotice(ref.data,null,message));
      if(body.needsSource)updates.push(changed(ref,{status:'needs_source',message}));
    }else{
      const mediaId=job.id+'_'+job.lease+'.mp4';
      requireThat(body.mediaId===mediaId && await bucket().head(mediaId),400,'The render did not upload a video.');
      const plan=body.plan??draft.data.plan,duration=Number(body.duration),sourceDuration=Number(body.sourceDuration);
      requireThat(plan?.scenes?.length && duration>0 && sourceDuration>=duration-.15 && Number.isFinite(duration+sourceDuration),400,'Invalid rendered video metadata.');
      const first=!draft.data.plan;
      updates.push(changed(draft,{status:'ready',plan,title:first?text(plan.title,120):draft.data.title,caption:first?text(plan.caption,2200):draft.data.caption,mediaId,duration,sourceDuration,message:'',uncertain:false}),...sendNotice(ref.data,draft.data,'Your editable video draft is ready.',{expectedMedia:mediaId}));
    }
  }else if(job.type==='publish'){
    if(problem)updates.push(changed(draft,{status:'publish_failed',message:problem,uncertain:!!body.uncertain}));
    else{
      requireThat(text(body.postId,220),400,'The platform did not return a published post ID.');
      const u=text(body.postUrl,1600);
      updates.push(changed(draft,{status:'published',message:'Published to Instagram.',postId:text(body.postId,220),postUrl:/^https:\/\/(www\.)?instagram\.com\//.test(u)?u:null,uncertain:false}));
    }
  }else if(job.type==='notify'&&problem){
    // Keep the draft ready; replay only through the provider's stable idempotency key.
    updates[0]=changed(j,{status:job.attempts<3?'queued':'failed',lease:null,until:0,lastError:problem});
  }
  await commit(...updates);return {ok:true};
}
