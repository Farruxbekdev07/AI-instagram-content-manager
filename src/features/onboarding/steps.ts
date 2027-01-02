/** Shared by the browser and the server. The order is stored by number, so add new steps at the end. */
export const STEPS = ["welcome", "userType", "language", "niche", "audience", "tone", "goals"] as const;
export type Step = (typeof STEPS)[number];
export const LAST_STEP = STEPS.length - 1;
/** The steps before this one cannot be skipped. */
export const REQUIRED_STEPS = 4;

export const USER_TYPES = ["creator", "smm", "agency", "business"] as const;
export type UserType = (typeof USER_TYPES)[number];
/** Who is likely to work for clients. Everyone can add brands. */
export const worksForClients = (type: UserType | null) => type === "smm" || type === "agency";
