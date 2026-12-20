import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { AppError } from '../core/errors.js';
import { openDialogCookie } from './credentials.js';

export async function loginDialog(setup: (cookie: string) => Promise<void>, signal: AbortSignal) {
  if (process.platform !== 'win32') throw new AppError('UNSUPPORTED_PLATFORM', 'The login window requires Windows.');
  const cancelled = () => new AppError('CANCELLED', 'Login cancelled.');
  if (signal.aborted) throw cancelled();
  const child = spawn(fileURLToPath(new URL('../studio/RbxLogin.exe', import.meta.url)), [], {
    stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true,
  });
  child.stdin.on('error', () => {});
  const closed = new Promise<number | null>(resolve => {
    child.once('error', () => resolve(null));
    child.once('close', resolve);
  });
  const stop = () => { child.kill(); };
  signal.addEventListener('abort', stop, { once: true });
  try {
    const lines = createInterface({ input: child.stdout });
    child.stdin.write('RBX_CLI_LOGIN_V1\n');
    for await (const line of lines) {
      if (signal.aborted) throw cancelled();
      try {
        const cookie = await openDialogCookie(line);
        if (signal.aborted) throw cancelled();
        await setup(cookie);
      } catch (e) {
        child.stdin.end(e instanceof AppError && e.httpStatus === 401 ? 'invalid\n' : 'failed\n');
        await closed;
        throw e;
      }
      child.stdin.end('ok\n');
      await closed;
      return;
    }
    const code = await closed;
    if (signal.aborted || code === 130) throw cancelled();
    if (code === 2) throw new AppError('ARGUMENT_ERROR', 'The RBX CLI login window is already open.');
    throw new AppError('CREDENTIAL_STORE_UNAVAILABLE', 'Cannot open RBX CLI login. Reinstall or build the Windows helpers.');
  } finally {
    signal.removeEventListener('abort', stop);
    child.stdin.destroy();
    if (child.exitCode === null) stop();
  }
}
