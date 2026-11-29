import { access, mkdtemp, open, readFile, rm, stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { command, ffmpeg } from './process.mjs';
import { measureMusicProfile, describeMusicProfile } from './music-profile.mjs';

const support=join(homedir(),'Library/Application Support/Reel Studio');
const unavailable=()=>({status:'unavailable',description:'Audio could not be verified for this source.'});
const exists=async file=>access(file).then(()=>true,()=>false);

// The audio classifier is optional. Signal energy alone cannot distinguish narration, music or effects.
async function classify(wav) {
  const python=process.env.REEL_AUDIO_PYTHON || join(support,'audio-runtime/bin/python');
  const model=process.env.REEL_AUDIO_TAG_MODEL || join(support,'models/yamnet.tflite');
  if (!await exists(python)||!await exists(model))return [];
  const script=fileURLToPath(new URL('./audio-tags.py',import.meta.url));
  try {
    const result=await command(python,[script,model,wav],{timeout:90000});
    return JSON.parse(result.stdout).slice(0,140);
  } catch {return [];}
}

async function transcribe(wav, out, events) {
  const model=process.env.REEL_WHISPER_MODEL||join(support,'models/ggml-base-q5_1.bin');
  const voice=/speech|narration|conversation|speaking|monologue|whispering/i;
  if (!events.some(e=>voice.test(e.label)&&e.confidence>=0.38)||!await exists(model))return [];
  try{
    await command(process.env.REEL_WHISPER_BIN||'whisper-cli',
      ['-m',model,'-f',wav,'-l','auto','-oj','-of',out,'-np','-ng','-t','4'],{timeout:110000});
    const json=JSON.parse(await readFile(out+'.json','utf8'));
    return (json.transcription||[]).map(x=>({start:x.offsets.from/1000,end:x.offsets.to/1000,text:String(x.text||'').trim()}))
      .filter(x=>x.text&&!/^(?:\[.*\]|\(.*\))$/.test(x.text)&&events.some(e=>voice.test(e.label)&&e.end>=x.start&&e.start<=x.end)).slice(0,140);
  }catch{return [];}
}

async function measure(file, workDir, raw=false) {
  const tmp=await mkdtemp(join(workDir,'audio-'));
  try{
    const wav=join(tmp,'track.wav');
    const args=raw?['-f','s16le','-ar','16000','-ac','1']:[];
    const r=await command(ffmpeg,['-nostdin','-v','error','-y',...args,'-i',file,'-map','0:a:0','-t','600','-ac','1','-ar','16000','-c:a','pcm_s16le',wav],{timeout:75000,allowFailure:true});
    if(r.code!==0)return /matches no streams|does not contain any stream/i.test(r.stderr)?{status:'no_track',description:'The supplied file has no audio track.'}:unavailable();
    const bytes=await readFile(wav);
    let p=12, samples;
    while(p+8<=bytes.length){
      const n=bytes.readUInt32LE(p+4);
      if(bytes.toString('ascii',p,p+4)==='data'){samples=bytes.subarray(p+8,p+8+n);break;}
      p+=8+n+(n%2);
    }
    if(!samples?.length)return unavailable();
    const duration=Number((samples.length/32000).toFixed(2)),onsets=[];
    let peak=0,previous=0,mean=0;
    for(let off=0;off+1<samples.length;off+=3200){
      let power=0,count=0;
      for(let j=off;j+1<Math.min(samples.length,off+3200);j+=2){
        const v=samples.readInt16LE(j)/32768;
        peak=Math.max(peak,Math.abs(v));power+=v*v;count++;
      }
      const level=Math.sqrt(power/Math.max(1,count)),time=off/32000;
      if(time>0&&level>0.028&&level>previous*1.65&&level>mean*1.3&&(!onsets.length||time-onsets.at(-1)>.24))onsets.push(Number(time.toFixed(2)));
      previous=level;mean=mean?mean*.82+level*.18:level;
    }
    if(peak<.002)return {status:'silent',duration,measuredThrough:duration,description:'The decoded track contains no appreciable sound.'};
    const events=await classify(wav),segments=await transcribe(wav,join(tmp,'speech'),events);
    const labels=[...new Set(events.filter(e=>e.confidence>=.38).map(e=>e.label))].slice(0,6);
    const musicProfile=measureMusicProfile(samples);
    const classification=labels.length?'Local audio analysis detected '+labels.join(', ').toLowerCase()+'.':'Audio is present. Sound types could not be identified confidently.';
    const description=[classification,describeMusicProfile(musicProfile)].filter(Boolean).join(' ');
    return {status:'analyzed',duration,measuredThrough:duration,description,...(musicProfile?{musicProfile}:{}),onsets:onsets.slice(0,150),events,segments,transcript:segments.map(s=>s.text).join(' ').slice(0,10000)};
  } finally {await rm(tmp,{recursive:true,force:true});}
}
export async function analyzeAudio(file,workDir){
  try{return await measure(file,workDir);}catch{return unavailable();}
}

export async function analyzePublicAudio(id,workDir){
  if(!/^[\w-]{4,64}$/.test(id)||!workDir)return unavailable();
  const docker=process.env.REEL_DOCKER_BIN||'/usr/local/bin/docker';
  if(!await exists(docker))return unavailable();
  const tmp=await mkdtemp(join(workDir,'public-audio-')),name='reel-audio-'+randomUUID();
  const raw=join(tmp,'playback.pcm');let output;
  try{
    output=await open(raw,'wx',0o600);
    const args=['run','--rm','--pull=never','--init','--name',name,'--read-only','--cap-drop=ALL',
      '--security-opt','no-new-privileges','--pids-limit=384','--cpus=2','--memory=950m','--shm-size=192m',
      '--tmpfs','/tmp:rw,nosuid,nodev,size=360m','-e','HOME=/tmp/reel-home','-e','XDG_RUNTIME_DIR=/tmp/reel-runtime',
      '-i','reel-studio-public-audio:local'];
    const child=spawn(docker,args,{stdio:['pipe',output.fd,'ignore']});
    child.stdin.on('error',()=>{});child.stdin.end(id);
    const timeout=setTimeout(()=>{child.kill('SIGKILL');void command(docker,['rm','-f',name],{timeout:8000,allowFailure:true}).catch(()=>{});},205000);
    let code;
    try{code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);});}finally{clearTimeout(timeout);}
    if(code!==0||(await stat(raw)).size<3200)return unavailable();
    return await measure(raw,tmp,true);
  } catch{return unavailable();}finally{await output?.close();await rm(tmp,{recursive:true,force:true});}
}
