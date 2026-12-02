import {createHash} from "node:crypto";

/** Legacy uid-only connections belong exclusively to the original profile. */
export function instagramProfileId(value: unknown): string {
  if (value === undefined) return "primary";
  if (typeof value !== "string" || !value || value.length > 128 || value.includes("/")) {
    throw new Error("올바른 프로필을 선택해주세요.");
  }
  return value;
}

export function ownsInstagramProfile(user: Record<string, unknown> | undefined, profileId: string): boolean {
  if (!user) return false;
  const workspaces = Array.isArray(user.profileWorkspaces) ? user.profileWorkspaces : [];
  if (workspaces.length === 0) return profileId === "primary";
  return workspaces.some((workspace) => workspace?.id === profileId);
}

export function instagramConnectionId(uid: string, profileId: string): string {
  if (profileId === "primary") return uid;
  return `profile_${createHash("sha256").update(JSON.stringify([uid, profileId])).digest("hex")}`;
}
