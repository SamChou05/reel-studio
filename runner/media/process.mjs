import { spawn } from 'node:child_process';
import ffmpegInstaller from '@ffmpeg-installer/ffmpeg';

export const ffmpeg = process.env.FFMPEG_PATH || ffmpegInstaller.path;

export function command(executable, args, { cwd, input, timeout = 45000, allowFailure = false, env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '',
      stderr = '',
      timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeout);
    for (const [stream, write] of [
      [
        child.stdout,
        (chunk) => {
          stdout = (stdout + chunk).slice(-100000);
        }
      ],
      [
        child.stderr,
        (chunk) => {
          stderr = (stderr + chunk).slice(-32000);
        }
      ]
    ])
      stream.setEncoding('utf8').on('data', write);
    child.stdin.on('error', () => {});
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) return reject(new Error('The process timed out.'));
      if (code !== 0 && !allowFailure) return reject(new Error('The process exited unsuccessfully.'));
      resolve({ code, stdout, stderr });
    });
    child.stdin.end(input);
  });
}

export class MediaError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'MediaError';
    this.code = code;
  }
}
