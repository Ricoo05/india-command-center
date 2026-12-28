import type { IncidentFeed } from '../shared/incidents.ts';

// GDELT may need a manifest and several archives. Its shared request can
// finish in the background without blocking access to publisher evidence.
export async function incidentSnapshot(read:()=>Promise<IncidentFeed>, budgetMs=4500) {
  let timer:ReturnType<typeof setTimeout>|undefined;
  try {
    return await Promise.race([
      read(),
      new Promise<undefined>(resolve=>{timer=setTimeout(()=>resolve(undefined),budgetMs);}),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
