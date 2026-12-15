import { requirePermission } from "@/lib/server/session";
import { PageHeader } from "@/components/ui/primitives";
import { SettingsClient } from "@/components/admin/settings-client";
import { env } from "@/lib/server/env";
import { allSettings } from "@/lib/server/settings";
import { sourceInfo } from "@/lib/server/leads";
import { queryOne } from "@/lib/server/db";

export const metadata = { title: "Integrations & Settings" };

export default async function SettingsPage() {
  const user = await requirePermission("integrations.manage");
  const [settings, src, token] = await Promise.all([
    allSettings(),
    sourceInfo(),
    queryOne<{ scopes: string }>(`SELECT scopes FROM oauth_tokens WHERE user_id = $1`, [user.id]),
  ]);
  return (
    <div>
      <PageHeader eyebrow="Admin" title="Integrations & Settings" description="Identity provider, the pipeline source sheet, Drive sample mapping and caching." />
      <SettingsClient
        integration={{
          googleConfigured: env.googleConfigured,
          redirectUri: `${env.appUrl}/api/auth/callback`,
          allowedDomains: env.allowedEmailDomains,
          bootstrapAdmins: env.bootstrapAdminEmails,
          spreadsheetId: env.sourceSpreadsheetId,
          sheetGid: env.sourceSheetGid,
          sessionAbsoluteHours: env.sessionAbsoluteHours,
          sessionIdleMinutes: env.sessionIdleMinutes,
          retentionDays: env.auditRetentionDays,
          driveConnected: Boolean(token?.scopes.includes("drive.readonly")),
        }}
        settings={settings as { auto_provision_domain_users: boolean; drive_listing_cache_minutes: number }}
        lastImport={
          src
            ? {
                id: String(src.id),
                kind: src.source_kind,
                ref: src.source_ref,
                records: src.record_count,
                active: src.active_count,
                dropped: src.dropped_count,
                by: src.imported_by,
                at: src.imported_at.toISOString(),
                sha: src.source_sha256,
              }
            : null
        }
      />
    </div>
  );
}
