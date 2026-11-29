import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { command, ffmpeg, MediaError } from './process.mjs';

const instagramAudioOptions = ['-c:a', 'aac', '-ar', '48000', '-ac', '2'];

function invalid() {
  return new MediaError('instagram_media_invalid', 'The stored draft is not a readable Instagram video.');
}

// Read the ISO BMFF box lengths, so e.g. a tag in an H.264 payload cannot be mistaken for metadata.
function boxes(bytes, start, end) {
  const result = [];
  for (let at = start; at < end; ) {
    if (end - at < 8) throw invalid();
    let size = bytes.readUInt32BE(at),
      header = 8;
    if (size === 1) {
      if (end - at < 16) throw invalid();
      size = Number(bytes.readBigUInt64BE(at + 8));
      header = 16;
    } else if (size === 0) size = end - at;
    if (!Number.isSafeInteger(size) || size < header || size > end - at) throw invalid();
    result.push({ type: bytes.toString('ascii', at + 4, at + 8), at, start: at + header, end: at + size });
    at += size;
  }
  return result;
}

function child(bytes, parent, type, skip = 0) {
  if (!parent || parent.start + skip > parent.end) throw invalid();
  return boxes(bytes, parent.start + skip, parent.end).find((box) => box.type === type);
}

function word(bytes, box, offset) {
  if (!box || offset < 0 || box.start + offset + 4 > box.end) throw invalid();
  return bytes.readUInt32BE(box.start + offset);
}

function duration(bytes, box, offset) {
  if (bytes[box.start] !== 1) return word(bytes, box, offset);
  if (box.start + offset + 8 + 8 > box.end) throw invalid();
  // Version 1 uses eight more bytes for creation/modification times; the duration follows
  // the four-byte timescale (mvhd/mdhd) or track ID and reserved field (tkhd).
  return Number(bytes.readBigUInt64BE(box.start + offset + 8));
}

function descriptor(bytes, at, end, tag) {
  if (at >= end || bytes[at++] !== tag) return null;
  let length = 0;
  for (let i = 0; i < 4 && at < end; i++) {
    const n = bytes[at++];
    length = length * 128 + (n & 127);
    if (!(n & 128)) return at + length <= end ? { start: at, end: at + length } : null;
  }
  return null;
}

// mp4a can wrap multiple codecs, and the outer sample-entry channel count may say two for mono.
// The MPEG-4 DecoderSpecificInfo contains the actual AAC profile, sampling rate and channels.
function audioDescription(bytes, entry) {
  if (word(bytes, entry, 8) >>> 16) return null;
  const esds = child(bytes, entry, 'esds', 28);
  if (!esds) return null;
  const es = descriptor(bytes, esds.start + 4, esds.end, 3);
  if (!es || es.end - es.start < 3) return null;
  const flags = bytes[es.start + 2];
  let at = es.start + 3;
  if (flags & 0x80) at += 2;
  if (flags & 0x40) at += 1 + (bytes[at] || 0);
  if (flags & 0x20) at += 2;
  const config = descriptor(bytes, at, es.end, 4);
  if (!config || config.end - config.start < 13 || bytes[config.start] !== 0x40) return null;
  const specific = descriptor(bytes, config.start + 13, config.end, 5);
  if (!specific || specific.end - specific.start < 2) return null;
  const bits = bytes.readUInt16BE(specific.start);
  const rates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
  return {
    aac: bits >>> 11 === 2,
    channels: (bits >>> 3) & 15,
    rate: rates[(bits >>> 7) & 15],
    peakBitrate: bytes.readUInt32BE(config.start + 5),
    bitrate: bytes.readUInt32BE(config.start + 9)
  };
}

export function inspectInstagramMp4(bytes) {
  const top = boxes(bytes, 0, bytes.length);
  const moov = top.find((b) => b.type === 'moov'),
    mdat = top.find((b) => b.type === 'mdat');
  if (!moov || !mdat) throw invalid();
  const header = child(bytes, moov, 'mvhd');
  const clock = word(bytes, header, bytes[header?.start] === 1 ? 20 : 12);
  if (!clock) throw invalid();
  const tracks = [];
  let edits = false;
  for (const trak of boxes(bytes, moov.start, moov.end).filter((b) => b.type === 'trak')) {
    const tkhd = child(bytes, trak, 'tkhd'),
      mdia = child(bytes, trak, 'mdia');
    const hdlr = child(bytes, mdia, 'hdlr');
    const type = word(bytes, hdlr, 8);
    const edts = child(bytes, trak, 'edts');
    if (edts && child(bytes, edts, 'elst')) edits = true;
    if (type !== 0x76696465 && type !== 0x736f756e) continue; // vide and soun
    const sampleTable = child(bytes, child(bytes, mdia, 'minf'), 'stbl');
    const description = child(bytes, sampleTable, 'stsd');
    if (!tkhd || !description || word(bytes, description, 4) !== 1) throw invalid();
    const [entry] = boxes(bytes, description.start + 8, description.end);
    if (!entry) throw invalid();
    const track = {
      type: type === 0x76696465 ? 'video' : 'audio',
      codec: entry.type,
      seconds: duration(bytes, tkhd, 20) / clock,
      sampleTable
    };
    if (track.type === 'audio' && entry.type === 'mp4a') Object.assign(track, audioDescription(bytes, entry));
    tracks.push(track);
  }
  const video = tracks.find((t) => t.type === 'video'),
    audio = tracks.find((t) => t.type === 'audio');
  if (
    !video ||
    !['avc1', 'avc3', 'hvc1', 'hev1'].includes(video.codec) ||
    !Number.isFinite(video.seconds) ||
    video.seconds <= 0
  )
    throw invalid();
  // AAC's 128 kb/s encoder target is an average; its reported bitrate varies slightly with content.
  const declaredRate = audio ? Math.max(audio.peakBitrate || 0, audio.bitrate || 0) : 0;
  const audioCompatible =
    !!audio?.aac &&
    [1, 2].includes(audio.channels) &&
    audio.rate > 0 &&
    audio.rate <= 48000 &&
    audio.bitrate > 0 &&
    declaredRate >= 128000 * 0.97 &&
    // A short AAC sequence can use a per-channel bit reservoir, which evens out over longer files.
    declaredRate <= 128000 * 1.02 + (6144 * audio.channels) / audio.seconds;
  return {
    duration: video.seconds,
    audioDuration: audio?.seconds,
    hasAudio: !!audio,
    audioCompatible,
    channels: audio?.channels,
    sampleRate: audio?.rate,
    audioBitrate: audio?.bitrate,
    fastStart: moov.at < mdat.at,
    editLists: edits,
    compatible: audioCompatible && !edits && moov.at < mdat.at
  };
}

export async function encodeInstagramAudio(inputFile, output, seconds, bitrate = 128000) {
  const input = inputFile ? ['-i', inputFile] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo'];
  await command(
    ffmpeg,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-nostdin',
      ...input,
      '-map',
      '0:a:0',
      ...instagramAudioOptions,
      '-b:a', String(bitrate),
      '-t',
      String(seconds),
      '-y',
      output
    ],
    { timeout: 120000 }
  );
}

export async function muxInstagramSoundtrack(picture, inputFile, encoded, output, seconds) {
  let bitrate = 128000;
  for (let attempt = 0; attempt < 3; attempt++) {
    await encodeInstagramAudio(inputFile, encoded, seconds, bitrate);
    await finalizeInstagramMp4(picture, encoded, output);
    const info = inspectInstagramMp4(await readFile(output));
    if (info.audioCompatible) return;
    if (!(info.audioBitrate > 128000)) break;
    // FFmpeg AAC can overshoot its target on dense stereo. Correct its measured
    // average while keeping the stream-copy mux's 128 kb/s delivery descriptor.
    bitrate = Math.floor(bitrate * 127500 / info.audioBitrate);
  }
  throw new MediaError('instagram_audio_invalid', 'The AAC track could not be encoded at the supported delivery bitrate.');
}

export async function finalizeInstagramMp4(picture, audio, output) {
  // Keep the first H.264 keyframe (whose DTS can be negative), but start AAC at its first
  // *presented* packet. Seeking the independent audio input drops encoder priming once.
  await command(
    ffmpeg,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-nostdin',
      '-i',
      picture,
      '-ss',
      '0',
      '-i',
      audio,
      '-map',
      '0:v:0',
      '-map',
      '1:a:0',
      '-c',
      'copy',
      // Preserve the 128k target in the AAC descriptor even for low-complexity or silent tracks.
      '-b:a',
      '128k',
      '-use_editlist',
      '0',
      '-movflags',
      '+faststart+negative_cts_offsets',
      '-y',
      output
    ],
    { timeout: 120000 }
  );
}

export async function prepareInstagramVideo(video, workDir) {
  const info = inspectInstagramMp4(video);
  if (info.compatible) return video;
  const temp = await mkdtemp(join(workDir, 'instagram-video-'));
  try {
    const original = join(temp, 'source.mp4'),
      output = join(temp, 'ready.mp4');
    await writeFile(original, video, { mode: 0o600 });
    if (!info.audioCompatible) {
      await muxInstagramSoundtrack(original, info.hasAudio ? original : null, join(temp, 'sound.m4a'), output,
        Math.min(info.audioDuration || info.duration, info.duration));
    } else await finalizeInstagramMp4(original, original, output);
    return await readFile(output);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
