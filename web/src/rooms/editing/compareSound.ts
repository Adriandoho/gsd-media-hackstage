// The sound of a compared pair. Two versions play side by side on one clock,
// and after a cut their sound is no longer the same, so only one is heard.

export interface Pair {
  left: number;
  right: number;
}

/** What the creator picked with the speaker button, kept with the pair it was picked for. */
export interface SoundChoice extends Pair {
  version: number;
}

/**
 * The version that is heard: the one the creator picked for this pair, else
 * the newer one, on the right. A pick made for another pair does not carry over.
 */
export function heardVersion(pair: Pair, choice: SoundChoice | null): number {
  const picked = choice !== null && choice.left === pair.left && choice.right === pair.right;
  return picked && (choice.version === pair.left || choice.version === pair.right) ? choice.version : pair.right;
}
