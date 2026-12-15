-- Default roles and permissions. Admins can change role_permissions at runtime
-- from User Management; every change is written to admin_audit_events.
INSERT INTO roles (key, label, description) VALUES
  ('admin', 'Admin', 'Full access, user management, audit logs, integrations and configuration'),
  ('leadership', 'Leadership', 'All company records, sample previews, QC reports, analytics and user activity'),
  ('team_member', 'Team Member', 'Assigned company records, accessible sample previews and own activity')
ON CONFLICT (key) DO NOTHING;

INSERT INTO role_permissions (role, permission) VALUES
  ('admin', 'dashboard.view'),
  ('admin', 'leads.view_all'),
  ('admin', 'samples.preview'),
  ('admin', 'samples.download'),
  ('admin', 'qc.view_reports'),
  ('admin', 'analytics.view'),
  ('admin', 'export.pipeline'),
  ('admin', 'export.user_activity'),
  ('admin', 'audit.view_all'),
  ('admin', 'audit.view_own'),
  ('admin', 'login_activity.view'),
  ('admin', 'users.manage'),
  ('admin', 'integrations.manage'),

  ('leadership', 'dashboard.view'),
  ('leadership', 'leads.view_all'),
  ('leadership', 'samples.preview'),
  ('leadership', 'samples.download'),
  ('leadership', 'qc.view_reports'),
  ('leadership', 'analytics.view'),
  ('leadership', 'export.pipeline'),
  ('leadership', 'audit.view_all'),
  ('leadership', 'audit.view_own'),
  ('leadership', 'login_activity.view'),

  ('team_member', 'dashboard.view'),
  ('team_member', 'samples.preview'),
  ('team_member', 'qc.view_reports'),
  ('team_member', 'analytics.view'),
  ('team_member', 'export.pipeline'),
  ('team_member', 'audit.view_own')
ON CONFLICT DO NOTHING;
