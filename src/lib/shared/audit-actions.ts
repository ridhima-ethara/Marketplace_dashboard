// Canonical action names for the audit trail.
export const AUDIT_ACTIONS = {
  "auth.signed_in": "User signed in",
  "auth.signed_out": "User signed out",
  "drive.connected": "Google Drive access granted",
  "dashboard.viewed": "Dashboard viewed",
  "company.opened": "Company details opened",
  "sample_folder.opened": "Sample folder opened",
  "sample_file.previewed": "Sample file previewed",
  "pdf.viewed": "PDF viewed",
  "image.viewed": "Image viewed",
  "dataset.downloaded": "Dataset downloaded",
  "qc_report.viewed": "QC report viewed",
  "search.performed": "Search performed",
  "filters.applied": "Filters applied",
  "data.exported": "Data exported",
  "user.permissions_changed": "User permissions changed",
  "integration.config_changed": "Integration configuration changed",
  "access.denied": "Access denied",
} as const;

export type AuditAction = keyof typeof AUDIT_ACTIONS;

export function actionLabel(a: string): string {
  return (AUDIT_ACTIONS as Record<string, string>)[a] ?? a;
}

/** Actions a browser may report via the beacon endpoint (page-level views only). */
export const BEACON_ACTIONS = ["dashboard.viewed", "company.opened"] as const;
export type BeaconAction = (typeof BEACON_ACTIONS)[number];
