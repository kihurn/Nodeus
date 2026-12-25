import crypto from "node:crypto";
import { db } from "../db.js";
import { recordAuditEvent } from "../security-audit.js";
import { findImported, restoreImported } from "./switch-list.js";
import { listManagedDevices } from "./db.js";
import { leavingGroups } from "../groups.js";
import type {
  BatchType,
  DiscoveryBatchRow,
  DiscoveryCandidateRow,
  ManagedDeviceRow,
} from "./db.js";

export interface CommitBatchActor {
  userId?: string | null;
  email?: string | null;
  ipAddress?: string | null;
}

export interface CommitBatchResult {
  batch: DiscoveryBatchRow;
  devicesCreated: ManagedDeviceRow[];
  linksCreated: number;
}

export interface UndoBatchResult {
  batch: DiscoveryBatchRow;
  restoredCandidates: number;
  detachedChildDevices: number;
  removedLinks: number;
}

export function listDiscoveryBatches(limit = 50): DiscoveryBatchRow[] {
  const safeLimit = Math.min(200, Math.max(1, Math.floor(limit)));
  return db
    .prepare(
      `SELECT * FROM discovery_batches ORDER BY approved_at DESC LIMIT ?`,
    )
    .all(safeLimit) as DiscoveryBatchRow[];
}

export function getBatchCommitPreview(scanJobId: string): {
  scanJobId: string;
  highConfidenceCount: number;
  reviewQueueCount: number;
  highConfidenceCandidates: Array<{
    id: string;
    hostname: string;
    mgmtIp: string;
    vendor: string;
    role: string;
    building: string | null;
    floor: string | null;
    confidenceScore: number;
  }>;
  reviewCandidatesCount: number;
} {
  const pending = db
    .prepare(
      `SELECT * FROM discovery_candidates
       WHERE scan_job_id = ? AND triage_status = 'pending'
       ORDER BY confidence_score DESC, hostname ASC`,
    )
    .all(scanJobId) as DiscoveryCandidateRow[];

  const high = pending.filter(
    (c) =>
      c.confidence_score >= 90 &&
      c.ssh_verified === 1 &&
      !c.dedup_match_id,
  );
  const review = pending.length - high.length;

  return {
    scanJobId,
    highConfidenceCount: high.length,
    reviewQueueCount: review,
    highConfidenceCandidates: high.map((c) => ({
      id: c.id,
      hostname: c.hostname,
      mgmtIp: c.mgmt_ip,
      vendor: c.vendor,
      role: c.role,
      building: c.building,
      floor: c.floor,
      confidenceScore: c.confidence_score,
    })),
    reviewCandidatesCount: review,
  };
}

/**
 * Transactional commit of approved discovery candidates into managed_devices + managed_links.
 * Preserves manual_notes and prevents duplicate chassis_serial collisions.
 */
export function commitApprovalBatch(input: {
  candidateIds: string[];
  batchType: BatchType;
  scanJobId?: string | null;
  actor: CommitBatchActor;
}): CommitBatchResult {
  const uniqueIds = Array.from(new Set(input.candidateIds.map((id) => id.trim()).filter(Boolean)));
  if (uniqueIds.length === 0) {
    throw new Error("No candidates selected for approval batch.");
  }

  const now = new Date().toISOString();
  const batchId = crypto.randomUUID();

  const tx = db.transaction(() => {
    const candidates: DiscoveryCandidateRow[] = [];
    const fetchStmt = db.prepare(`SELECT * FROM discovery_candidates WHERE id = ?`);
    for (const id of uniqueIds) {
      const row = fetchStmt.get(id) as DiscoveryCandidateRow | undefined;
      if (row && row.triage_status === "pending") {
        candidates.push(row);
      }
    }

    if (candidates.length === 0) {
      throw new Error("Selected candidates are no longer pending review.");
    }

    db.prepare(
      `INSERT INTO discovery_batches (
        id, scan_job_id, batch_type, device_count, status, approved_by, approved_at
      ) VALUES (?, ?, ?, ?, 'committed', ?, ?)`,
    ).run(
      batchId,
      input.scanJobId ?? candidates[0].scan_job_id ?? null,
      input.batchType,
      candidates.length,
      input.actor.email ?? null,
      now,
    );

    const insertDeviceStmt = db.prepare(
      `INSERT INTO managed_devices (
        id, hostname, mgmt_ip, chassis_serial, vendor, os_version, model, role,
        building, floor, status, parent_device_id, approved_batch_id,
        manual_notes, polling_enabled, source, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unknown', NULL, ?, ?, 1, 'discovery', ?, ?)`,
    );

    const updateCandidateStmt = db.prepare(
      `UPDATE discovery_candidates
       SET triage_status = ?, batch_id = ?, updated_at = ?
       WHERE id = ?`,
    );

    const targetTriage = input.batchType === "auto_approved" ? "auto_approved" : "approved";
    const createdMapByHostname = new Map<string, string>();
    const createdDevices: ManagedDeviceRow[] = [];

    // Also inspect existing devices to resolve LLDP parent links
    const existingRows = db
      .prepare(`SELECT id, hostname, mgmt_ip FROM managed_devices`)
      .all() as Array<{ id: string; hostname: string; mgmt_ip: string }>;
    for (const ex of existingRows) {
      createdMapByHostname.set(ex.hostname.toLowerCase(), ex.id);
      createdMapByHostname.set(ex.mgmt_ip, ex.id);
    }

    const confirmStmt = db.prepare(
      `UPDATE managed_devices SET
         hostname = ?, mgmt_ip = ?, chassis_serial = ?, vendor = ?, os_version = ?, model = COALESCE(?, model), role = CASE WHEN role_by_hand THEN role ELSE ? END,
         building = COALESCE(?, building), floor = COALESCE(?, floor), approved_batch_id = ?,
         manual_notes = COALESCE(?, manual_notes), polling_enabled = 1, source = 'discovery', updated_at = ?
       WHERE id = ?`,
    );
    const deviceIds = new Map<string, string>();

    for (const c of candidates) {
      const imported = findImported(listManagedDevices(), c.mgmt_ip, c.hostname);
      const deviceId = imported?.id ?? `dev-${c.id}`;
      deviceIds.set(c.id, deviceId);
      // Guard unique chassis_serial collisions cleanly
      const normalizedSerial = c.chassis_serial?.trim() ? c.chassis_serial.trim() : null;
      if (normalizedSerial) {
        const collision = db
          .prepare(`SELECT id FROM managed_devices WHERE chassis_serial = ?`)
          .get(normalizedSerial) as { id: string } | undefined;
        if (collision) {
          throw new Error(
            `Chassis serial collision on ${c.hostname} (${normalizedSerial}). Resolve duplicate in Review Queue.`,
          );
        }
      }

      if (imported) {
        confirmStmt.run(
          c.hostname,
          c.mgmt_ip,
          normalizedSerial,
          c.vendor,
          c.os_version ?? null,
          c.model ?? null,
          c.role,
          c.building ?? null,
          c.floor ?? null,
          batchId,
          c.manual_notes ?? null,
          now,
          deviceId,
        );
      } else insertDeviceStmt.run(
        deviceId,
        c.hostname,
        c.mgmt_ip,
        normalizedSerial,
        c.vendor,
        c.os_version ?? null,
        c.model ?? null,
        c.role,
        c.building ?? null,
        c.floor ?? null,
        batchId,
        c.manual_notes ?? null,
        now,
        now,
      );

      updateCandidateStmt.run(targetTriage, batchId, now, c.id);
      createdMapByHostname.set(c.hostname.toLowerCase(), deviceId);
      createdMapByHostname.set(c.mgmt_ip, deviceId);

      const created = db
        .prepare(`SELECT * FROM managed_devices WHERE id = ?`)
        .get(deviceId) as ManagedDeviceRow;
      createdDevices.push(created);
    }

    // Link parent_device_id and insert managed_links for LLDP parents found
    let linksCreated = 0;
    const setParentStmt = db.prepare(
      `UPDATE managed_devices SET parent_device_id = ? WHERE id = ?`,
    );
    const insertLinkStmt = db.prepare(
      `INSERT INTO managed_links (
        id, source_device_id, source_port, target_device_id, target_port,
        protocol, approved_batch_id, created_at
      ) VALUES (?, ?, ?, ?, ?, 'lldp', ?, ?)`,
    );

    for (const c of candidates) {
      const ref = c.lldp_parent_ref?.trim();
      if (!ref) continue;
      const parentId =
        createdMapByHostname.get(ref.toLowerCase()) ??
        createdMapByHostname.get(ref) ??
        null;
      const childId = deviceIds.get(c.id)!;
      if (!parentId || parentId === childId) continue;

      setParentStmt.run(parentId, childId);
      insertLinkStmt.run(
        crypto.randomUUID(),
        parentId,
        c.parent_port ?? "",
        childId,
        c.lldp_port ?? "",
        batchId,
        now,
      );
      linksCreated += 1;
    }

    const batch = db
      .prepare(`SELECT * FROM discovery_batches WHERE id = ?`)
      .get(batchId) as DiscoveryBatchRow;

    return { batch, devicesCreated: createdDevices, linksCreated };
  });

  const result = tx();

  recordAuditEvent({
    actorUserId: input.actor.userId,
    actorEmail: input.actor.email,
    action:
      input.batchType === "auto_approved"
        ? "discovery_batch_auto_approved"
        : "discovery_batch_approved",
    target: result.batch.id,
    ipAddress: input.actor.ipAddress,
    outcome: "success",
    metadata: {
      deviceCount: result.devicesCreated.length,
      linksCreated: result.linksCreated,
      batchType: input.batchType,
    },
  });

  return result;
}

/**
 * Transactional rollback of an approved discovery batch:
 * 1. Disables polling on rolled-back devices
 * 2. Preserves any manual_notes back onto discovery_candidates
 * 3. Restores candidates to triage_status = 'pending'
 * 4. Detaches any child devices' parent_device_id pointers referencing removed parents
 * 5. Removes orphan managed_links touching removed devices or belonging to the batch
 * 6. Removes the batch's managed_devices rows and marks the batch 'undone'
 * 7. Writes an immutable 'discovery_batch_undone' audit log entry
 */
export function undoApprovalBatch(
  batchId: string,
  actor: CommitBatchActor,
): UndoBatchResult {
  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    const batch = db
      .prepare(`SELECT * FROM discovery_batches WHERE id = ?`)
      .get(batchId) as DiscoveryBatchRow | undefined;
    if (!batch) {
      throw new Error("Discovery batch not found.");
    }
    if (batch.status === "undone") {
      throw new Error("Discovery batch has already been undone.");
    }

    const batchDevices = db
      .prepare(`SELECT id, manual_notes FROM managed_devices WHERE approved_batch_id = ?`)
      .all(batchId) as Array<{ id: string; manual_notes: string | null }>;

    const deviceIds = batchDevices.map((d) => d.id);

    // 1. Disable polling first (explicitly logged state transition before removal)
    db.prepare(`UPDATE managed_devices SET polling_enabled = 0 WHERE approved_batch_id = ?`).run(
      batchId,
    );

    // 2. Preserve manual_notes from managed_devices onto matching candidates
    const preserveNotesStmt = db.prepare(
      `UPDATE discovery_candidates
       SET manual_notes = COALESCE(?, manual_notes),
           triage_status = 'pending',
           updated_at = ?
       WHERE id = ? AND batch_id = ?`,
    );

    for (const dev of batchDevices) {
      if (dev.id.startsWith("dev-")) {
        const candidateId = dev.id.slice(4);
        preserveNotesStmt.run(dev.manual_notes, now, candidateId, batchId);
      }
    }

    // Ensure any other candidates tied to this batch return to pending (keep batch_id history cleared)
    const restoreInfo = db
      .prepare(
        `UPDATE discovery_candidates
         SET triage_status = 'pending', updated_at = ?
         WHERE batch_id = ?`,
      )
      .run(now, batchId);

    // 3. Detach child parent_device_id pointers referencing any rolled-back parent
    let detachedChildDevices = 0;
    let removedLinks = 0;
    if (deviceIds.length > 0) {
      const placeholders = deviceIds.map(() => "?").join(", ");
      const detachInfo = db
        .prepare(
          `UPDATE managed_devices
           SET parent_device_id = NULL, updated_at = ?
           WHERE parent_device_id IN (${placeholders})`,
        )
        .run(now, ...deviceIds);
      detachedChildDevices = detachInfo.changes;

      const linkInfo = db
        .prepare(
          `DELETE FROM managed_links
           WHERE approved_batch_id = ?
              OR source_device_id IN (${placeholders})
              OR target_device_id IN (${placeholders})`,
        )
        .run(batchId, ...deviceIds, ...deviceIds);
      removedLinks = linkInfo.changes;
    } else {
      const linkInfo = db
        .prepare(`DELETE FROM managed_links WHERE approved_batch_id = ?`)
        .run(batchId);
      removedLinks = linkInfo.changes;
    }

    // 4. Remove rolled-back devices; the ones from an imported list go back to the list
    restoreImported(batchId);
    leavingGroups(deviceIds, () => db.prepare(`DELETE FROM managed_devices WHERE approved_batch_id = ?`).run(batchId));

    // 5. Mark batch undone
    db.prepare(
      `UPDATE discovery_batches
       SET status = 'undone', undone_by = ?, undone_at = ?
       WHERE id = ?`,
    ).run(actor.email ?? null, now, batchId);

    const updatedBatch = db
      .prepare(`SELECT * FROM discovery_batches WHERE id = ?`)
      .get(batchId) as DiscoveryBatchRow;

    return {
      batch: updatedBatch,
      restoredCandidates: Math.max(restoreInfo.changes, batchDevices.length),
      detachedChildDevices,
      removedLinks,
    };
  });

  const result = tx();

  recordAuditEvent({
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "discovery_batch_undone",
    target: batchId,
    ipAddress: actor.ipAddress,
    outcome: "success",
    metadata: {
      restoredCandidates: result.restoredCandidates,
      detachedChildDevices: result.detachedChildDevices,
      removedLinks: result.removedLinks,
    },
  });

  return result;
}
