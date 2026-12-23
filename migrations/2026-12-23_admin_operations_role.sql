-- Admin Operations is a staff role with admin operation privileges.
-- The Admin role is website administration, kept for the admin@mapmobile.admin
-- account and never created or assigned from the staff screens.

INSERT INTO public.app_roles (key, label, sort_order, is_staff, is_console, is_full_access, is_creatable, description)
VALUES
    ('admin_operations', 'Admin Operations', 6, true, true, false, true, 'Staff account with admin operation privileges'),
    ('admin',            'Admin',            7, true, true, true,  false, 'Website administration account with full access'),
    ('developer',        'Developer',        8, true, true, true,  false, 'Developer account for local development')
ON CONFLICT (key) DO UPDATE SET
    label = EXCLUDED.label,
    sort_order = EXCLUDED.sort_order,
    is_staff = EXCLUDED.is_staff,
    is_console = EXCLUDED.is_console,
    is_full_access = EXCLUDED.is_full_access,
    is_creatable = EXCLUDED.is_creatable,
    description = EXCLUDED.description,
    updated_at = now();

-- Admin Operations gets every operational permission. Website settings and
-- system administration stay with the Admin role.
DELETE FROM public.role_permissions WHERE role = 'admin_operations';
INSERT INTO public.role_permissions (role, permission_key, min_level)
SELECT 'admin_operations', key, 1
FROM public.permissions
WHERE key NOT IN ('system.admin', 'site.view', 'site.manage')
ON CONFLICT (role, permission_key) DO UPDATE SET min_level = EXCLUDED.min_level;
