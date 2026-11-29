// This process runs in a disposable container. Its only audio device is a private virtual sink.
import { chromium } from 'playwright-core';
import { spawn, execFileSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';

async function run() {
  let input = '';
  for await (const chunk of process.stdin) input += chunk.toString();
  const id = input.trim();
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(id)) throw Error('Invalid Reel');
  await mkdir(process.env.XDG_RUNTIME_DIR, { recursive: true, mode: 0o700 });
  await mkdir(process.env.HOME, { recursive: true, mode: 0o700 });
  execFileSync('pulseaudio', ['--daemonize=yes', '--exit-idle-time=-1', '--log-target=stderr'], {
    stdio: 'ignore'
  });
  execFileSync('pactl', ['load-module', 'module-null-sink', 'sink_name=reel', 'rate=16000'], {
    stdio: 'ignore'
  });
  execFileSync('pactl', ['set-default-sink', 'reel'], { stdio: 'ignore' });
  const browser = await chromium.launch({
    executablePath: '/usr/bin/chromium',
    ignoreDefaultArgs: ['--mute-audio'],
    args: ['--autoplay-policy=no-user-gesture-required'],
    env: { ...process.env, PULSE_SINK: 'reel' }
  });
  let capture;
  try {
    const page = await browser.newPage({ viewport: { width: 480, height: 800 } });
    const target = 'https://www.instagram.com/reel/' + id + '/embed/captioned/';
    const response = await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 18000 });
    if (!response?.ok() || page.url() !== target) throw Error('Public player unavailable');
    const control = page.getByRole('button', { name: 'Control', exact: true }).first();
    if (await control.isVisible()) await control.click({ timeout: 3000 });
    const player = page.locator('video').first();
    await player.waitFor({ state: 'visible', timeout: 6000 });
    const duration = await player.evaluate(async (video) => {
      if (video.mediaKeys) throw Error('Protected playback');
      video.addEventListener(
        'encrypted',
        () => {
          video.dataset.protectedPlayback = '1';
          video.pause();
        },
        { once: true }
      );
      await video.play();
      video.pause();
      video.currentTime = 0;
      video.loop = false;
      video.muted = false;
      video.volume = 1;
      return video.duration;
    });
    if (!Number.isFinite(duration) || duration < 0.4 || duration > 180)
      throw Error('Public audio outside supported duration');
    await page.waitForFunction(
      () => {
        const video = document.querySelector('video');
        return video && !video.seeking && video.readyState >= 2 && video.currentTime < 0.1;
      },
      null,
      { timeout: 5000 }
    );
    capture = spawn(
      'parec',
      [
        '--device=reel.monitor',
        '--raw',
        '--format=s16le',
        '--rate=16000',
        '--channels=1',
        '--latency-msec=45',
        '--process-time-msec=15'
      ],
      { stdio: ['ignore', 'pipe', 'ignore'] }
    );
    const chunks = [];
    let size = 0;
    capture.stdout.on('data', (b) => {
      size += b.length;
      if (size <= 7 * 1024 * 1024) chunks.push(b);
    });
    const closed = once(capture, 'close');
    await Promise.race([
      once(capture.stdout, 'data'),
      wait(2500).then(() => {
        throw Error('Virtual sink did not start');
      })
    ]);
    const startByte = size;
    await player.evaluate(async (v) => {
      v.addEventListener(
        'ended',
        () => {
          v.dataset.captureEnded = '1';
        },
        { once: true }
      );
      await v.play();
    });
    const deadline = Date.now() + duration * 1000 + 10000;
    let played = 0,
      finished = false;
    while (Date.now() < deadline) {
      const state = await player.evaluate((v) => ({
        time: v.currentTime,
        end: v.ended || v.dataset.captureEnded === '1',
        blocked: !!v.dataset.protectedPlayback || !!v.mediaKeys
      }));
      if (state.blocked) throw Error('Protected playback');
      played = Math.max(played, state.time);
      if (state.end || state.time >= duration - 0.2 || (played >= duration - 0.4 && state.time < 0.3)) {
        // Some public players re-loop just before the native ended event.
        // Allow the final fraction and PulseAudio's short monitor latency to drain.
        await wait(1000 * Math.max(0, Math.min(0.25, duration - state.time)) + 90);
        finished = true;
        break;
      }
      await wait(45);
    }
    capture.kill('SIGTERM');
    await closed;
    const expected = 2 * Math.round(duration * 16000),
      available = size - startByte;
    if (process.env.REEL_CAPTURE_DEBUG === '1')
      process.stderr.write(
        JSON.stringify({ duration, played, finished, recordedSeconds: available / 32000 }) + '\n'
      );
    if (
      !finished ||
      played < duration - 0.4 ||
      available < expected - 3200 ||
      available > expected + 24000 ||
      size > 7 * 1024 * 1024
    )
      throw Error('Incomplete or unsynchronized public audio');
    const data = Buffer.concat(chunks).subarray(startByte, startByte + Math.min(expected, available));
    let peak = 0;
    for (let i = 0; i + 1 < data.length; i += 2) peak = Math.max(peak, Math.abs(data.readInt16LE(i)));
    if (peak < 45) throw Error('Public audio could not be verified');
    process.stdout.write(data);
  } finally {
    if (capture && !capture.killed) capture.kill('SIGTERM');
    await browser.close();
  }
}
run().catch(() => {
  process.stderr.write('The signed-out public player did not provide usable audio.\n');
  process.exitCode = 1;
});
