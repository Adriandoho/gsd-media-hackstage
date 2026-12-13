import { needsClipApproval, type Asset, type StudioStage, type Workspace } from '../../data/workspace';

export function approved(stage: StudioStage) {
  return stage.approved_asset_id !== null && stage.asset_ids.includes(stage.approved_asset_id);
}

/** Shared wording for the preview and the last check before the write. */
export function transferBlock(project: Workspace, asset: Asset): string | null {
  if (project.primary_asset_id !== null) {
    return asset.id === project.primary_asset_id
      ? null
      : 'Proiectul are deja o sursă. Selectează clipul marcat „Sursă” pentru a continua.';
  }
  if (asset.role !== 'variant' || asset.kind !== 'video') {
    return 'Alege o variantă video disponibilă în acest proiect.';
  }
  if (needsClipApproval(project, asset.id)) {
    return 'Alege o variantă video aprobată în una dintre etapele proiectului.';
  }
  return null;
}

/** Select the exact stored variant once. Reopening its source is read-only. */
export async function selectClip(
  project: Workspace,
  clip: Asset,
  select: (ws: Workspace, asset: Asset) => Promise<Workspace>,
) {
  const asset = project.assets.find((a) => a.id === clip.id && a.kind === 'video');
  if (!asset) throw new Error('Alege o variantă video disponibilă în acest proiect.');
  const blocked = transferBlock(project, asset);
  if (blocked) throw new Error(blocked);
  return asset.id === project.primary_asset_id ? project : select(project, asset);
}
