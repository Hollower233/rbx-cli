import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { AppError, id } from '../core/errors.js';
import { studioTransport } from './mcp.js';

interface Instance {
  id: string;
  placeId: number | string;
  peers?: { edit?: string; server?: string };
}
export function selectEdit(instances: Instance[], place: string, { allowPlay = false } = {}) {
  const matches = instances.filter((i) => String(i.placeId) === place && i.peers?.edit && (allowPlay || !i.peers.server));
  if (matches.length > 1) throw new AppError('STUDIO_NOT_FOUND', 'Multiple Edit sessions for Place ' + place);
  return matches[0]?.id;
}

export type ExecuteEdit = (code: string) => Promise<unknown>;
export async function withCommunityEdit<T>(place: string, signal: AbortSignal, run: (execute: ExecuteEdit) => Promise<T>, options: { allowPlay?: boolean } = {}) {
  id(place);
  if (signal.aborted) throw new AppError('CANCELLED', 'Operation cancelled.');
  const entry = createRequire(import.meta.url).resolve('@chrrxs/robloxstudio-mcp');
  const child = spawn(process.execPath, [entry], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  const rpc = await studioTransport(child, signal);
  try {
    for (let attempt = 0; attempt < 12; attempt++) {
      const inventory = (await rpc.tool('get_connected_instances', {})) as { instances: Instance[] };
      if (!Array.isArray(inventory?.instances)) throw new AppError('INVALID_RESPONSE', 'Invalid community MCP inventory');
      const instance_id = selectEdit(inventory.instances, place, options);
      const peer = inventory.instances.find((i) => i.id === instance_id)?.peers?.edit;
      let first = true;
      if (instance_id)
        return await run(async (code) => {
          if (!first) {
            const fresh = (await rpc.tool('get_connected_instances', {})) as { instances: Instance[] };
            if (
              !Array.isArray(fresh?.instances) ||
              selectEdit(fresh.instances, place, options) !== instance_id ||
              fresh.instances.find((i) => i.id === instance_id)?.peers?.edit !== peer
            )
              throw new AppError('STUDIO_NOT_FOUND', 'Studio session changed. Check the editor before retrying.');
          }
          first = false;
          const guard =
            'assert(tostring(game.PlaceId) == "' +
            place +
            '" and game:GetService("RunService"):IsEdit(), "Wrong Studio session")\n';
          const result = (await rpc.tool('execute_luau', { instance_id, target: 'edit', code: guard + code }, 60000)) as {
            success?: boolean;
            returnValue?: unknown;
            error?: string;
            message?: string;
          };
          if (!result?.success || result.returnValue === undefined)
            throw new AppError(
              'INVALID_RESPONSE',
              String(result?.error ?? result?.message ?? 'Unknown Studio outcome, check before retrying').slice(0, 500),
            );
          if (typeof result.returnValue === 'string') {
            try {
              return JSON.parse(result.returnValue);
            } catch {
              /* plain text */
            }
          }
          return result.returnValue;
        });
      await delay(400, undefined, { signal });
    }
    throw new AppError('STUDIO_NOT_FOUND', 'Check the robloxstudio-mcp plugin and run rbx studio open --place ' + place);
  } finally {
    rpc.dispose();
  }
}
