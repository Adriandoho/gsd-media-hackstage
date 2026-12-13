// What the Editing Room keeps in the browser so that a reload can reopen the
// project. Engine mode only: in examples mode the project lives in memory and
// is gone with the page.
//
// The record holds project and job IDs plus source metadata. An empty assetId
// means a project started with an idea or reference before the creator chose
// a clip. Reopen reads its current workspace. The transcript is never stored: the
// words spoken in a clip do not belong in a browser that others may use. The
// clip itself is not stored either. After a reload the source is read from the
// engine by its asset id.

import type { Origin } from './session';

/**
 * What the room knows about the source clip. `null` means not known, as for a
 * legacy project opened by ID without stored source metadata.
 */
export interface ClipInfo {
  assetId: string;
  durationS: number | null;
  /** True when the upload found words, false when it found none. */
  hasWords: boolean | null;
}

export interface Remembered {
  projectId: string;
  /** Name of the picked file, shown as the project title. */
  name: string;
  clip: ClipInfo;
  styleId: string | null;
  /** Preview job id per version. */
  previews: Record<number, string>;
  /** The final job of this session, if one was started. */
  exportJob: string | null;
  /** Where each version came from, as far as this browser saw it (D26). */
  origins: Record<number, Origin>;
  /** For a restored version, the version it copies. */
  restored: Record<number, number>;
}

export interface Memory {
  load(): Remembered | null;
  forProject?(id: string): Remembered | null;
  forget?(id: string): void;
  save(record: Remembered): void;
  clear(): void;
}

type KeyValue = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const KEY = 'gsd.editing.v1';

/** The first shape of the record kept the whole upload response, transcript included. */
interface OldUpload {
  project_id?: unknown;
  asset_id?: unknown;
  duration_s?: unknown;
  transcript?: unknown;
}

function clipFrom(record: { clip?: unknown; upload?: unknown }, projectId: string): { clip: ClipInfo; old: boolean } | null {
  const clip = record.clip as Partial<ClipInfo> | null | undefined;
  if (typeof clip === 'object' && clip !== null && typeof clip.assetId === 'string') {
    return {
      clip: {
        assetId: clip.assetId,
        durationS: typeof clip.durationS === 'number' ? clip.durationS : null,
        hasWords: typeof clip.hasWords === 'boolean' ? clip.hasWords : null,
      },
      old: false,
    };
  }
  const upload = record.upload as OldUpload | null | undefined;
  if (typeof upload === 'object' && upload !== null && typeof upload.asset_id === 'string' && upload.project_id === projectId) {
    return {
      clip: {
        assetId: upload.asset_id,
        durationS: typeof upload.duration_s === 'number' ? upload.duration_s : null,
        hasWords: Array.isArray(upload.transcript) ? upload.transcript.length > 0 : null,
      },
      old: true,
    };
  }
  return null;
}

function read(value: unknown): { record: Remembered; old: boolean } | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Partial<Remembered> & { upload?: unknown };
  if (typeof raw.projectId !== 'string' || typeof raw.name !== 'string') return null;
  if (typeof raw.previews !== 'object' || raw.previews === null) return null;
  const source = clipFrom(raw, raw.projectId);
  if (!source) return null;
  return {
    record: {
      projectId: raw.projectId,
      name: raw.name,
      clip: source.clip,
      styleId: typeof raw.styleId === 'string' ? raw.styleId : null,
      previews: raw.previews,
      exportJob: typeof raw.exportJob === 'string' ? raw.exportJob : null,
      origins: raw.origins ?? {},
      restored: raw.restored ?? {},
    },
    old: source.old,
  };
}

/**
 * A memory backed by the browser's storage. A browser that refuses storage, a
 * full quota or a damaged record all behave as "nothing remembered".
 */
export function browserMemory(storage: KeyValue | null, key: string = KEY, library = false): Memory {
  let written: string | null = null;

  function save(record: Remembered) {
    const text = JSON.stringify(record);
    if (text === written) return;
    try {
      storage?.setItem(key, text);
      if (library) storage?.setItem(key + '.' + record.projectId, text);
      written = text;
    } catch {
      // Storage is full or refused. The session still works until the next reload.
    }
  }

  return {
    forProject(id) {
      if (!library) return null;
      const record = browserMemory(storage, key + '.' + id).load();
      return record?.projectId === id ? record : null;
    },
    forget(id) {
      if (library) browserMemory(storage, key + '.' + id).clear();
    },
    load() {
      try {
        const raw = storage?.getItem(key) ?? null;
        if (raw === null) return null;
        const found = read(JSON.parse(raw));
        if (!found) return null;
        // A record in the first shape still holds a transcript. Rewrite it at once, without one.
        if (found.old) save(found.record);
        return found.record;
      } catch {
        return null;
      }
    },
    save,
    clear() {
      written = null;
      try {
        storage?.removeItem(key);
      } catch {
        // Nothing to clear.
      }
    },
  };
}
