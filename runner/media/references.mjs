import { mkdir, mkdtemp, open, stat, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { ffmpeg, command, MediaError } from './process.mjs';
import { describeFrames } from './planner.mjs';
import { chromium } from 'playwright-core';
import { compileTimeline, timelineTimes } from './reference-timeline.mjs';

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
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (entity, value) => {
      const point = /^x/i.test(value) ? parseInt(value.slice(1), 16) : Number(value);
      return point <= 0x10ffff ? String.fromCodePoint(point) : entity;
    })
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
    if (name === property) return cleanText(entry.match(/\bcontent=(["'])([\s\S]*?)\1/i)?.[2]);
  }
  return '';
}
function captionedEmbed(html) {
  // Read only the visible embed markup. Comments and serialized application state are outside the caption.
  const block = html.match(/<div\b[^>]*\bclass=["']Caption["'][^>]*>([\s\S]*?)(?=<\/?div\b)/i)?.[1] || '';
  const caption = cleanText(
    block.replace(/<a\b[^>]*\bclass=["']CaptionUsername["'][^>]*>[\s\S]*?<\/a>/i, '').replace(/<[^>]+>/g, ' ')
  );
  const poster = (html.match(/<img\b[^>]*>/gi) || []).find((tag) =>
    /\bclass=["']EmbeddedMediaImage["']/i.test(tag)
  );
  const image = poster?.match(/\bsrc=(["'])(.*?)\1/i)?.[2]?.replace(/&amp;/g, '&');
  return { caption, image };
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
    const reel = 'https://www.instagram.com/reel/' + id + '/';
    const response = await fetch(reel, {
      redirect: 'error',
      signal: AbortSignal.timeout(5500)
    });
    if (!response.ok) return {};
    const page = await limitedBody(response);
    const description = previewMeta(page, 'og:description') || previewMeta(page, 'description');
    const title = previewMeta(page, 'og:title');
    const restricted =
      /^(?:log in|login|sign in)\b|(?:this|the) (?:post|reel|account|page|content) (?:is private|is unavailable|isn.t available|has been removed)|embedding (?:is |has been )?disabled/i;
    if (restricted.test(title) || restricted.test(description)) return {};
    const generic =
      /^(?:Instagram|Instagram photos and videos|See (?:Instagram )?photos and videos|Create an account|Sign up)\b/i;
    const quoted = description.match(/^(?:[\d.,KM]+\s+\w+,?\s*)*[-–]\s*[^:]+:\s*"([\s\S]*)"\.?\s*$/i)?.[1];
    const caption = quoted ?? (generic.test(description) ? '' : description);
    const preview = {
      caption,
      player: reel + 'embed/captioned/',
      image: previewMeta(page, 'og:image'),
      video: previewMeta(page, 'og:video:secure_url') || previewMeta(page, 'og:video')
    };
    if (words(caption).length >= 3) return preview;
    // Instagram's public captioned embed can provide text when its ordinary page is only a shell.
    const embedded = await fetch(preview.player, {
      redirect: 'error',
      signal: AbortSignal.timeout(5500)
    })
      .then(limitedBody)
      .catch(() => '');
    const visible = captionedEmbed(embedded);
    return {
      ...preview,
      caption: visible.caption || caption,
      image: visible.image || (generic.test(title) ? '' : preview.image)
    };
  } catch {
    return {};
  }
}

// Sample what a signed-out viewer can see in Instagram's public player.
// Keep temporary screenshots only. A private, disabled, or unplayable embed falls back to its public preview.
export async function inspectPublicPlayer(url, folder, launch = () => chromium.launch({ timeout: 5000 })) {
  if (!/^https:\/\/www\.instagram\.com\/reel\/[\w-]{4,64}\/embed\/captioned\/$/.test(url || '')) return null;
  let browser,
    context,
    timer,
    framesDir,
    complete = false;
  try {
    browser = await launch();
    timer = setTimeout(() => void browser.close().catch(() => {}), 75000);
    context = await browser.newContext({
      acceptDownloads: false,
      serviceWorkers: 'block',
      viewport: { width: 440, height: 820 }
    });
    await context.route('**/*', (route) => {
      const dest = new URL(route.request().url());
      return dest.protocol === 'https:' &&
        /(?:^|\.)(?:instagram\.com|cdninstagram\.com|fbcdn\.net)$/.test(dest.hostname)
        ? route.continue()
        : route.abort();
    });
    const page = await context.newPage();
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 6500 });
    if (!response?.ok() || page.url() !== url) return null;
    const player = page.locator('video').first();
    await player.waitFor({ state: 'visible', timeout: 4500 });
    const playing = await player.evaluate((video) => !video.paused);
    if (!playing)
      await page.getByRole('button', { name: 'Control', exact: true }).first().click({ timeout: 2200 });
    await page.waitForFunction(
      () => {
        const video = document.querySelector('video');
        return (
          video &&
          !video.paused &&
          video.currentTime > 0 &&
          video.readyState >= 2 &&
          Number.isFinite(video.duration)
        );
      },
      null,
      { timeout: 4000 }
    );
    const duration = await player.evaluate((video) => {
      video.pause();
      return video.duration;
    });
    if (duration < 0.5) return null;
    await mkdir(folder, { recursive: true });
    framesDir = await mkdtemp(path.join(folder, 'frames-'));
    const frames = [];
    const times = timelineTimes(duration);
    for (const at of times) {
      await player.evaluate((video, seconds) => {
        video.currentTime = seconds;
      }, at);
      await page.waitForFunction(
        (seconds) => {
          const video = document.querySelector('video');
          return (
            video && !video.seeking && video.readyState >= 2 && Math.abs(video.currentTime - seconds) < 0.15
          );
        },
        at,
        { timeout: 2500 }
      );
      const frame = path.join(framesDir, 'ref-' + frames.length + '.jpg');
      await player.screenshot({ path: frame, type: 'jpeg', quality: 82, timeout: 2000 });
      frames.push(frame);
    }
    const evidence = await compileTimeline(frames, times, duration, framesDir);
    complete = true;
    return {
      ...evidence,
      audio: { status: 'unavailable', description: 'Audio was unavailable from the public player.' }
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    if (context) await context.close().catch(() => {});
    if (browser) await browser.close().catch(() => {});
    if (framesDir && !complete) await rm(framesDir, { recursive: true, force: true });
  }
}

// Only retrieve media URLs supplied by the known platform and on its own CDN.
// Block redirects and cap streamed bytes so a shared URL cannot target local services.
async function publicAsset(raw, type, folder, withAudio = true) {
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
    return await inspectLocalFile(local, folder, withAudio);
  } catch {
    return null;
  } finally {
    if (destination) await rm(destination, { recursive: true, force: true });
  }
}

async function inspectLocalFile(referencePath, folder, withAudio = true) {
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
  if (duration > 0.12) {
    const times = timelineTimes(duration);
    const interval = (times.at(-1) - times[0]) / (times.length - 1);
    const pattern = path.join(framesDir, 'ref-%03d.jpg');
    const args = [
      ...common,
      '-i',
      source,
      '-map',
      '0:v:0',
      '-an',
      '-vf',
      'fps=' +
        String(1 / interval) +
        ':start_time=0,scale=440:640:force_original_aspect_ratio=decrease,setsar=1',
      '-frames:v',
      String(times.length),
      '-q:v',
      '4',
      '-threads',
      '1',
      '-y',
      pattern
    ];
    await command(ffmpeg, args, { timeout: 65000 });
    const frames = [];
    for (let i = 0; i < times.length; i++) {
      const image = path.join(framesDir, 'ref-' + String(i + 1).padStart(3, '0') + '.jpg');
      if (
        !(await stat(image)
          .then((s) => s.size > 0)
          .catch(() => false))
      )
        break;
      frames.push(image);
    }
    // The fps filter can omit the last resampled frame when a source ends mid-interval.
    if (frames.length && frames.length < times.length && frames.length >= times.length - 1) {
      const last = path.join(framesDir, 'end.jpg');
      const end = await command(
        ffmpeg,
        [
          ...common,
          '-ss',
          times.at(-1).toFixed(3),
          '-i',
          source,
          '-map',
          '0:v:0',
          '-frames:v',
          '1',
          '-an',
          '-vf',
          'scale=440:640:force_original_aspect_ratio=decrease',
          '-q:v',
          '4',
          '-y',
          last
        ],
        { allowFailure: true, timeout: 5000 }
      );
      if (
        !end.code &&
        (await stat(last)
          .then((s) => s.size > 0)
          .catch(() => false))
      )
        frames.push(last);
    }
    if (frames.length < 2 || times[frames.length - 1] < duration - interval - 0.25)
      throw new MediaError('invalid_attachment', 'Could not decode the full visual timeline of this clip.');
    const visual = await compileTimeline(frames, times.slice(0, frames.length), duration, framesDir);
    const audio = withAudio ? await import('./reference-audio.mjs')
      .then(({ analyzeAudio }) => analyzeAudio(source, folder))
      .catch(() => ({ status: 'unavailable', description: 'Audio analysis was unavailable for this clip.' })) : null;
    return { ...visual, audio };
  }
  const destination = path.join(framesDir, 'still.jpg');
  const result = await command(
    ffmpeg,
    [
      ...common,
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
    ],
    { allowFailure: true, timeout: 14000 }
  );
  if (
    result.code ||
    !(await stat(destination)
      .then((file) => file.size > 0)
      .catch(() => false))
  )
    throw new MediaError(
      'invalid_attachment',
      'The uploaded media could not be decoded. Try exporting it as MP4 or JPEG.'
    );
  return { duration, frames: [destination] };
}

// Restore the visual evidence of an older reference without paying for a second analysis.
export async function captureSourceBoards({ url, referencePath, workDir }) {
  if (referencePath) return (await inspectLocalFile(referencePath, workDir, false)).frames;
  if (!url) return [];
  const preview = await metadata(url);
  const movie = await publicAsset(preview.video, 'video', workDir, false) || await inspectPublicPlayer(preview.player, workDir);
  return movie?.frames || [];
}

export async function analyzeReference({ url = '', note = '', referencePath, workDir = tmpdir() }) {
  note = String(note ?? '').slice(0, 1800);
  url = String(url ?? '').slice(0, 2048);
  const base = { url, note, frames: [], duration: null };
  if (referencePath) {
    const material = await inspectLocalFile(referencePath, workDir);
    const { duration, frames, timeline, audio } = material;
    const analysis = await describeFrames(frames, timeline, audio);
    return {
      ...base,
      duration,
      frames,
      sourceAvailable: true,
      usable: true,
      mode: timeline ? 'media' : 'cover',
      sampledFrameCount: material.sampledFrameCount || frames.length,
      ...(timeline ? { evidence: { timeline, audio }, formatBlueprint: analysis.formatBlueprint } : {}),
      summary: analysis.summary,
      keywords: [...new Set([...analysis.keywords, ...words(note)])].slice(0, 20)
    };
  }
  const preview = url ? await metadata(url) : {};
  const caption = preview.caption || '';
  const directMovie = await publicAsset(preview.video, 'video', workDir);
  const movie = directMovie || (await inspectPublicPlayer(preview.player, workDir));
  if (movie && !directMovie) {
    const reelId = new URL(preview.player).pathname.split('/')[2];
    movie.audio = await import('./reference-audio.mjs')
      .then(({ analyzePublicAudio }) => analyzePublicAudio(reelId, workDir))
      .catch(() => movie.audio);
  }
  const still = movie ? null : await publicAsset(preview.image, 'image', workDir);
  if (movie || still) {
    const material = movie || still;
    const { frames, timeline, audio } = material;
    const analysis = await describeFrames(frames, timeline, audio);
    const summary = [
      movie
        ? timeline
          ? 'Public video frames (' +
            timeline.sampleCount +
            ' samples from ' +
            timeline.coverageStart.toFixed(1) +
            ' to ' +
            timeline.coverageEnd.toFixed(1) +
            ' s):'
          : 'Public video frames:'
        : 'Public cover image only:',
      analysis.summary,
      caption ? 'Post caption: ' + caption : ''
    ]
      .filter(Boolean)
      .join(' ');
    return {
      ...base,
      duration: material.duration,
      frames,
      sampledFrameCount: material.sampledFrameCount || frames.length,
      ...(timeline ? { evidence: { timeline, audio }, formatBlueprint: analysis.formatBlueprint } : {}),
      sourceAvailable: true,
      usable: true,
      mode: movie ? 'media' : 'cover',
      summary,
      keywords: [...new Set([...analysis.keywords, ...words(caption + ' ' + note)])].slice(0, 20)
    };
  }
  if (caption && words(caption).length >= 3) {
    return {
      ...base,
      sourceAvailable: true,
      usable: true,
      mode: 'metadata',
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
