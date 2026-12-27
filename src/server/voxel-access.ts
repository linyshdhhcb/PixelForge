import type { FastifyRequest } from "fastify";
import { DomainFailure } from "./errors";
import { localSettingsOnly } from "./runtime-settings";

/** A rollout switch stops new work. Frozen local jobs and approved downloads remain usable. */
export function assertVoxelAccess(publicProxy: boolean, creating = true) {
  localSettingsOnly(publicProxy);
  if (creating && process.env.PIXELFORGE_VOXEL !== "1") {
    throw new DomainFailure("capability_missing", "Static voxel generation is disabled in this workspace.");
  }
}

export function requireLocalVoxel(request: FastifyRequest, creating = true) {
  assertVoxelAccess(request.headers["x-pixelforge-public-proxy"] === "1", creating);
}

export function voxelAvailable(request: FastifyRequest) {
  try {
    requireLocalVoxel(request);
    return true;
  } catch (error) {
    if (error instanceof DomainFailure && error.code === "capability_missing") return false;
    throw error;
  }
}
