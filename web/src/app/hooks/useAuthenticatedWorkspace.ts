import { useAtomValue } from 'jotai';
import type { Workspace } from '@shared/model';
import { workspaceAtom } from '../workspaceState';

export function useAuthenticatedWorkspace(): Workspace {
  const workspace = useAtomValue(workspaceAtom);
  if (!workspace) throw new Error('An authenticated workspace is required');
  return workspace;
}
