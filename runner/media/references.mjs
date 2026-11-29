import { mkdir, mkdtemp, open, stat, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { ffmpeg, command, MediaError } from './process.mjs';
import { describeFrames } from './planner.mjs';

const ignored = new Set(
  'a an as at be by in on or to of is it my me all also that could into mine give want this make send draft video reel source reference do create new hey please page account adapt use for the with named called can you like link https www instagram tiktok com would should version remake recreate one our profile channel post turn generate new output please draft social brand content something another'.split(
    ' '
  )
);
function words(text) {
  const clean = String(text || '').replace(/https?:\/\/\S+|@[\w.]+/gi, ' ');
  return [
    ...new Set(
      (clean.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}-]*/gu) || []).filter(
        (w) => !ignored.has(w) && w.length > 1
      )
    )
  ].slice(0, 25);
}
function hasBrief(note) {
  const cleaned = note.replace(/https?:\/\/\S+|@[\w.]+/gi, ' ').trim();
  // A routing instruction such as "make this for Orbit Notes" supplies no
  // observable creative detail, even though an account name has several words.
  const clauses = cleaned
    .split(/[.,;!?\n]+/)
    .flatMap((part) => part.split(/\s+(?=(?:but|keep|use the|focus on|make the|with a)\b)/i));
  return clauses.some((clause) => {
    const idea = clause
      .replace(/\b(?:for|to)\s+(?:my |the |our )?[\w .@-]+(?:account|page|channel|profile)?\s*$/i, '')
      .replace(/\b(?:post|send|publish|save|adapt|make) (?:this |it )?(?:on|to|as) .*$/i, '');
    return words(idea).length >= 2;
  });
}
function cleanText(s) {
  return (s || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#(?:39|x27);|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1000);
}
async function limitedBody(response) {
  if (!response.ok || !response.body) return '';
  const reader = response.body.getReader(),
    parts = [];
  let total = 0;
  try {
    while (total < 300000) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value.subarray(0, 300000 - total);
      parts.push(Buffer.from(chunk));
      total += chunk.byteLength;
    }
    return Buffer.concat(parts).toString('utf8');
  } finally {
    await reader.cancel().catch(() => {});
  }
}
function previewMeta(html, property) {
  for (const entry of html.match(/<meta\b[^>]+>/gi) || []) {
    const name = entry.match(/\b(?:property|name)=(["'])(.*?)\1/i)?.[2];
    if (name === property) return cleanText(entry.match(/\bcontent=(["'])(.*?)\1/i)?.[2]);
  }
  return '';
}
async function metadata(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return {};
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return {};
  const instagram = /^(www\.)?instagram\.com$/i.test(url.hostname);
  const tiktok = /^(?:(?:www|m|vm|vt)\.)?tiktok\.com$/i.test(url.hostname);
  if (!instagram && !tiktok) return {};
  try {
    if (tiktok) {
      const endpoint = new URL('https://www.tiktok.com/oembed');
      endpoint.searchParams.set('url', url.href);
      const response = await fetch(endpoint, { redirect: 'error', signal: AbortSignal.timeout(5500) });
      const payload = JSON.parse(await limitedBody(response));
      return { caption: cleanText(payload.title), image: payload.thumbnail_url };
    }
    const id = url.pathname.match(/^\/(?:reel|reels|p)\/([\w-]{4,64})(?:\/|$)/)?.[1];
    if (!id) return {};
    const response = await fetch('https://www.instagram.com/reel/' + id + '/', {
      redirect: 'error',
      signal: AbortSignal.timeout(5500)
    });
    const page = await limitedBody(response);
    const description = previewMeta(page, 'og:description').replace(
      /^[\d,\.KM]+ likes, [\d,\.KM]+ comments[\s–-]+/i,
      ''
    );
    const title = previewMeta(page, 'og:title');
    if (
      /^(?:Instagram|Log in)$/i.test(title) ||
      /log in to|login to|see (?:instagram )?photos and videos|create an account/i.test(description)
    )
      return {};
    return {
      caption: description,
      image: previewMeta(page, 'og:image'),
      video: previewMeta(page, 'og:video:secure_url') || previewMeta(page, 'og:video')
    };
  } catch {
    return {};
  }
}

// Only retrieve media URLs supplied by the known platform and on its own CDN.
// Block redirects and cap streamed bytes so a shared URL cannot target local services.
async function publicAsset(raw, type, folder) {
  if (typeof raw !== 'string') return null;
  const hosts =
    /(?:^|\.)(?:cdninstagram\.com|fbcdn\.net|tiktokcdn(?:-us|-eu)?\.com|tiktokv\.com|tiktokv\.us)$/i;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password || !hosts.test(url.hostname))
    return null;
  let destination;
  try {
    const response = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(type === 'video' ? 9500 : 5000)
    });
    if (!response.ok || !response.body) return null;
    const limit = type === 'video' ? 24 * 1024 * 1024 : 5 * 1024 * 1024;
    const mime = (response.headers.get('content-type') || '').toLowerCase();
    if (!mime.startsWith(type + '/') || Number(response.headers.get('content-length') || 0) > limit) {
      await response.body.cancel();
      return null;
    }
    const parts = [];
    let bytes = 0;
    for await (const part of response.body) {
      bytes += part.byteLength;
      if (bytes > limit) return null;
      parts.push(Buffer.from(part));
    }
    if (!bytes) return null;
    await mkdir(folder, { recursive: true });
    destination = await mkdtemp(path.join(folder, 'asset-'));
    const local = path.join(destination, 'source');
    await writeFile(local, Buffer.concat(parts), { mode: 0o600 });
    return await inspectLocalFile(local, folder);
  } catch {
    return null;
  } finally {
    if (destination) await rm(destination, { recursive: true, force: true });
  }
}

async function inspectLocalFile(referencePath, folder) {
  const source = path.resolve(referencePath),
    file = await stat(source);
  if (!file.isFile() || file.size === 0 || file.size > 96 * 1024 * 1024)
    throw new MediaError('invalid_attachment', 'Use a nonempty video or still image smaller than 96 MB.');
  const handle = await open(source, 'r');
  const header = Buffer.alloc(16);
  try {
    await handle.read(header, 0, 16, 0);
  } finally {
    await handle.close();
  }
  const jpeg = header[0] === 0xff && header[1] === 0xd8,
    png = header.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
  const webp = header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP';
  const mov = header.toString('ascii', 4, 8) === 'ftyp';
  const webm = header.subarray(0, 4).toString('hex') === '1a45dfa3';
  if (!jpeg && !png && !webp && !mov && !webm)
    throw new MediaError('invalid_attachment', 'Upload an MP4, MOV, WebM, PNG, JPEG, or WebP reference.');
  const common = [
    '-hide_banner',
    '-nostdin',
    '-max_alloc',
    '100000000',
    '-protocol_whitelist',
    'file,pipe',
    '-format_whitelist',
    'mov,matroska,webm,image2,jpeg_pipe,png_pipe,webp_pipe',
    '-threads',
    '1'
  ];
  let duration = null;
  if (mov || webm) {
    const probe = await command(ffmpeg, [...common, '-i', source], { allowFailure: true, timeout: 10000 });
    const time = probe.stderr.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
    if (time) duration = Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]);
    if (!/Video:/.test(probe.stderr))
      throw new MediaError('invalid_attachment', 'The attachment does not contain a readable video track.');
  }
  await mkdir(folder, { recursive: true });
  const framesDir = await mkdtemp(path.join(folder, 'frames-'));
  const positions =
    duration > 0 ? [0.12, 0.5, 0.85].map((r) => Math.max(0, Math.min(duration * r, duration - 0.06))) : [0];
  const frames = [];
  for (const seconds of positions) {
    const destination = path.join(framesDir, 'ref-' + frames.length + '.jpg');
    const args = [
      ...common,
      ...(seconds > 0 ? ['-ss', seconds.toFixed(2)] : []),
      '-i',
      source,
      '-map',
      '0:v:0',
      '-frames:v',
      '1',
      '-an',
      '-vf',
      'scale=640:640:force_original_aspect_ratio=decrease,setsar=1',
      '-q:v',
      '5',
      '-y',
      destination
    ];
    const result = await command(ffmpeg, args, { allowFailure: true, timeout: 14000 });
    if (
      !result.code &&
      (await stat(destination)
        .then((s) => s.size > 0)
        .catch(() => false))
    )
      frames.push(destination);
  }
  if (!frames.length)
    throw new MediaError(
      'invalid_attachment',
      'The uploaded media could not be decoded. Try exporting it as MP4 or JPEG.'
    );
  return { duration, frames };
}

export async function analyzeReference({ url = '', note = '', referencePath, workDir = tmpdir() }) {
  note = String(note ?? '').slice(0, 1800);
  url = String(url ?? '').slice(0, 2048);
  const base = { url, note, frames: [], duration: null };
  if (referencePath) {
    const { duration, frames } = await inspectLocalFile(referencePath, workDir);
    const analysis = await describeFrames(frames);
    return {
      ...base,
      duration,
      frames,
      sourceAvailable: true,
      usable: true,
      mode: 'media',
      summary: analysis.summary,
      keywords: [...new Set([...analysis.keywords, ...words(note)])].slice(0, 20)
    };
  }
  const preview = url ? await metadata(url) : {};
  const caption = preview.caption || '';
  const movie = await publicAsset(preview.video, 'video', workDir);
  const still = movie ? null : await publicAsset(preview.image, 'image', workDir);
  if (movie || still) {
    const material = movie || still;
    const analysis = await describeFrames(material.frames);
    const summary = [
      movie ? 'Public video frames:' : 'Public cover image only:',
      analysis.summary,
      caption ? 'Post caption: ' + caption : ''
    ]
      .filter(Boolean)
      .join(' ');
    return {
      ...base,
      ...material,
      sourceAvailable: true,
      usable: true,
      mode: movie ? 'media' : 'link-preview',
      summary,
      keywords: [...new Set([...analysis.keywords, ...words(caption + ' ' + note)])].slice(0, 20)
    };
  }
  if (caption && words(caption).length >= 3) {
    return {
      ...base,
      sourceAvailable: true,
      usable: true,
      mode: 'link-preview',
      summary: 'Public post caption: ' + caption,
      keywords: words(caption + ' ' + note)
    };
  }
  if (hasBrief(note)) {
    return {
      ...base,
      sourceAvailable: false,
      usable: true,
      mode: 'brief',
      summary: note,
      keywords: words(note)
    };
  }
  return {
    ...base,
    sourceAvailable: false,
    usable: false,
    mode: 'unavailable',
    summary:
      'The video could not be viewed from this link. Attach the clip or describe its subject and what you want to adapt.',
    keywords: []
  };
}
