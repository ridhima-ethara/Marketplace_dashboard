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
  // OTS data catalogue (buyer activity)
  "catalogue.viewed": "Catalogue viewed",
  "catalogue.searched": "Catalogue searched",
  "catalogue.coding_opened": "Coding datasets site opened",
  "dataset.viewed": "Dataset opened",
  "catalogue_sample.viewed": "Catalogue sample viewed",
  "catalogue_sample.downloaded": "Catalogue sample downloaded",
  "dataset.enquiry": "Dataset enquiry sent",
  "buyer.access_requested": "Catalogue access requested",
  "catalogue.changed": "Catalogue changed",
} as const;

export type AuditAction = keyof typeof AUDIT_ACTIONS;

export function actionLabel(a: string): string {
  return (AUDIT_ACTIONS as Record<string, string>)[a] ?? a;
}

/** Actions a browser may report via the beacon endpoint (page-level views only). */
export const BEACON_ACTIONS = ["dashboard.viewed", "company.opened"] as const;
export type BeaconAction = (typeof BEACON_ACTIONS)[number];

/** Actions the catalogue pages may report via the catalogue beacon (page-level views only). */
export const CATALOGUE_BEACON_ACTIONS = ["catalogue.viewed", "catalogue.searched", "catalogue.coding_opened", "dataset.viewed"] as const;
export type CatalogueBeaconAction = (typeof CATALOGUE_BEACON_ACTIONS)[number];
