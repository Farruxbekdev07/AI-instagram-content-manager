export const REEL_WIDTH = 1080;
export const REEL_HEIGHT = 1920;
export const REEL_FPS = 30;

/** A problem another attempt cannot fix. `category` is stored and turned into a message for the user. */
export class ReelError extends Error {
  constructor(readonly category: string) {
    super(`Reel assembly failed: ${category}`);
    this.name = "ReelError";
  }
}
