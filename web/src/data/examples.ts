// The shared fixtures from contract/examples, typed. These are the only
// source of data in examples mode. They are imported, never copied into web/.

import editV2Json from '@contract/edit-v2.json';
import editV1Json from '@contract/edit.json';
import errorJson from '@contract/error.json';
import jobsJson from '@contract/jobs.json';
import projectJson from '@contract/project.json';
import revisePositionJson from '@contract/revise-position.json';
import reviseJson from '@contract/revise.json';
import styleJson from '@contract/style.json';
import uploadJson from '@contract/upload.json';
import type { ApiErrorBody, Caption, Edit, Job, Project, Style, Upload } from './contract';

export const exampleUpload = uploadJson as Upload;
export const exampleStyle = styleJson as Style;
export const exampleEditV1 = editV1Json as Edit;
export const exampleEditV2 = editV2Json as Edit;
export const exampleProject = projectJson as Project;
export const exampleRevise = reviseJson as { project_id: string; base_version: number; request: string };
/** D32: moves only the first caption of v2 to the top. */
export const exampleRevisePosition = revisePositionJson as {
  project_id: string;
  base_version: number;
  changes: { captions: Caption[] };
};
export const exampleConflict =(errorJson as { error: ApiErrorBody }).error;
export const exampleJobs = jobsJson as {
  preview_v1: Job[];
  preview: Job[];
  failed: Job;
  final: Job;
};
