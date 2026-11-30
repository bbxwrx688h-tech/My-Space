import { atom, useAtomValue } from 'jotai';
import type { Workspace } from '@shared/model';

// undefined: loading, null: signed out, Workspace: authenticated snapshot.
export const workspaceAtom = atom<Workspace | null | undefined>(undefined);

export function useAuthenticatedWorkspace(): Workspace {
  const workspace = useAtomValue(workspaceAtom);
  if (!workspace) throw new Error('An authenticated workspace is required');
  return workspace;
}
