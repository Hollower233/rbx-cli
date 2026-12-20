import { checkReminder } from '../auth/session.js';
import { showGuardToast } from '../studio/guard-toast.js';
import { Agent, setGlobalDispatcher } from 'undici';
import { createServer, type Socket } from 'node:net';
import { randomUUID } from 'node:crypto';
import { errorInfo } from '../core/errors.js';
import { endpoint, sign, matches, readLine } from './pipe.js';
import { executeToolbox, StudioPool } from './runtime.js';

const { address, key } = endpoint(process.argv[2]!);
const resident = process.argv[3] === '--resident';
const pool = new StudioPool();
const http = new Agent({ connections: 4, keepAliveTimeout: 60_000, keepAliveMaxTimeout: 60_000 });
setGlobalDispatcher(http);
let active = 0;
let stopping = false;
let timer: NodeJS.Timeout | undefined;
async function monitorSession() {
  if (stopping) return;
  try {
    await checkReminder(process.argv[2]!, async state => {
      if (!stopping) await showGuardToast({
        title: state === 'missing' ? 'RBX CLI 未登录' : 'RBX CLI 登录已失效',
        body: '请运行 rbx auth cookie set',
      });
    });
  } catch { /* Session diagnostics must not interrupt toolbox requests. */ }
  if (!stopping) setTimeout(monitorSession, 3600000).unref();
}
function shutdown() {
  if (!stopping) {
    stopping = true;
    clearTimeout(timer);
    server.close();
  }
  if (!active) {
    pool.dispose();
    void http.close();
  }
}
function idle() {
  if (active) return;
  if (stopping) return shutdown();
  timer = setTimeout(() => {
    if (resident) pool.dispose();
    else shutdown();
  }, 120_000);
}
async function handle(socket: Socket) {
  const controller = new AbortController();
  socket.on('error', () => socket.destroy()).on('close', () => controller.abort());
  socket.setTimeout(5000, () => socket.destroy());
  const nonce = randomUUID();
  socket.write(nonce + ' ' + sign(key, 'server:' + nonce) + '\n');
  const line = await readLine(socket, 1024 * 1024);
  const body = line.slice(65);
  if (!matches(line.slice(0, 64), sign(key, nonce + ':' + body))) return socket.destroy();
  socket.setTimeout(0);
  try {
    const result = await executeToolbox(JSON.parse(body), controller.signal, pool);
    socket.end(JSON.stringify({ result }) + '\n');
  } catch (e) {
    socket.end(JSON.stringify({ error: errorInfo(e) }) + '\n');
  }
}
const server = createServer((socket) => {
  clearTimeout(timer);
  active++;
  void handle(socket)
    .catch(() => socket.destroy())
    .finally(() => {
      active--;
      idle();
    });
});
server.on('error', (e: NodeJS.ErrnoException) => process.exit(e.code === 'EADDRINUSE' ? 2 : 1));
server.listen(address, () => {
  if (resident) {
    // The host owns the only writer. EOF also handles an unexpected host exit.
    process.stdin.on('end', shutdown).on('error', shutdown).resume();
    process.stdout.write('ready\n');
    if (process.argv[4] === '--session-check') void monitorSession();
  }
  idle();
});
