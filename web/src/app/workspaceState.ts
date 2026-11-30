import { atom } from 'jotai';
import type { Workspace } from '@shared/model';

// undefined: loading, null: signed out, Workspace: authenticated snapshot.
export const workspaceAtom = atom<Workspace | null | undefined>(undefined);
