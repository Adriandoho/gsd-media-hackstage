// Shapes from contract v1 (contract/README.md and contract/examples).
// Keep these in step with the contract. Never add a field here first.

export type Aspect = '9:16' | '16:9' | '1:1' | string;

export interface Word {
  start: number;
  end: number;
  text: string;
}

export interface Upload {
  project_id: string;
  asset_id: string;
  duration_s: number;
  transcript: Word[];
}

export interface Style {
  id: string;
  name: string;
  description: string;
  aspect: Aspect;
  avg_shot_s: number;
  remove_pauses_over_s: number;
  hook: string;
  captions: { position: string; words_per_line: number; highlight: string };
  zoom_on_emphasis: number;
  broll_every_s: number;
  music_duck_db: number;
  look: string;
  end_card: boolean;
}

export interface Segment {
  src: string;
  in: number;
  out: number;
  speed?: number;
}

export interface Caption {
  start: number;
  end: number;
  text: string;
  emphasis: boolean;
  /** D32. Absent means the style's own place: see `captionPosition` in lib/timeline. */
  position?: CaptionPosition;
}

export type CaptionPosition = 'top' | 'center' | 'bottom';

export interface Zoom {
  at: number;
  scale: number;
  duration: number;
}

export interface Edit {
  id: string;
  project_id: string;
  version: number;
  style: string;
  aspect: Aspect;
  segments: Segment[];
  grade?: { brightness?: number; contrast?: number; saturation?: number; warmth?: number };
  effects?: {
    kind: 'blur' | 'monochrome' | 'vignette' | 'fade-in' | 'fade-out' | 'dip-black' | 'dip-white' | 'dissolve';
    at: number;
    duration: number;
  }[];
  captions: Caption[];
  zooms: Zoom[];
  broll: { at: number; src: string; duration: number; in?: number;
    position?: 'full' | 'center' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' }[];
  music: { src: string; volume_db: number; at?: number; in?: number; duration?: number } | null;
  look: string;
  end_card: { text: string; duration: number } | null;
  post: { caption: string; hashtags: string[] };
  ai_label: boolean;
}

export interface Project {
  project_id: string;
  head_version: number | null;
  approved_version: number | null;
  versions: number[];
}

export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed';
export type RenderQuality = 'preview' | 'final';

export interface ApiErrorBody {
  code: string;
  message: string;
  retryable: boolean;
  current_version?: number;
}

export interface Job {
  id: string;
  project_id: string;
  version: number;
  quality: RenderQuality;
  status: JobStatus;
  progress: number;
  result_url: string | null;
  error: ApiErrorBody | null;
}
