const PERMISSION_LABELS: Record<string, string> = {
  "db:view": "View databases",
  "db:create": "Create databases",
  "db:delete": "Delete databases",
  "db:export": "Export database backups",
  "db:import": "Restore database backups",
  "collection:view": "View collections",
  "collection:create": "Create collections",
  "collection:delete": "Delete collections",
  "document:view": "View documents",
  "document:query": "Search documents",
  "document:create": "Create documents",
  "document:update": "Edit documents",
  "document:delete": "Delete documents",
  "document:aggregate": "Run data summaries",
  "dashboard:view": "View dashboard metrics",
  "user:view": "View users",
  "user:create": "Create users",
  "user:update-role": "Change user roles",
  "user:reset-password": "Reset user passwords",
  "user:delete": "Delete users",
  "role:view": "View roles",
  "role:create": "Create roles",
  "role:delete": "Delete custom roles",
  "index:view": "View indexes",
  "index:create": "Create indexes",
  "index:delete": "Delete indexes",
};

export const permissionLabel = (permission: string): string => {
  if (Object.hasOwn(PERMISSION_LABELS, permission)) return PERMISSION_LABELS[permission];
  return String(permission)
    .split(":")
    .flatMap((part) => part.split("-"))
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
};
