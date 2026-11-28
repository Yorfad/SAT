#!/bin/bash
# ============================================
# Insertar datos iniciales (seed)
# Se ejecuta solo la primera vez que inicia MySQL
# ============================================

set -e

echo "==========================================="
echo "Insertando datos iniciales..."
echo "==========================================="

# Hash de password123 generado con bcryptjs
ADMIN_PASSWORD_HASH='\$2a\$10\$HLw4VW7.r0RyP4/kHGgXqOY7/g9NqH9nEJu5Qg5gqVk6kqYPrVPpO'

# Instancia aislada: una sola base de datos
db="$MYSQL_DATABASE"

echo ""
echo "Insertando datos en: $db"

mysql -u root -p"$MYSQL_ROOT_PASSWORD" "$db" << EOSQL

    -- ============================================
    -- 6. Usuario administrador inicial
    -- ============================================
    INSERT INTO users (email, password_hash, full_name, role, is_active)
    SELECT 'admin@sat.com', '$ADMIN_PASSWORD_HASH', 'Administrador', 'admin', 1
    WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = 'admin@sat.com');

    -- ============================================
    -- 8. Asignar admin al workspace general
    -- ============================================
    INSERT IGNORE INTO user_workspaces (user_id, workspace_id, role_in_workspace, is_primary)
    SELECT u.id, w.id, 'owner', TRUE
    FROM users u
    CROSS JOIN workspaces w
    WHERE u.email = 'admin@sat.com' AND w.slug = 'general';

    -- ============================================
    -- 9. Servicios básicos
    -- ============================================
    INSERT INTO services (service_name, description, default_price, recurrence_type, is_active, is_global)
    SELECT 'Declaración SAT', 'Declaración mensual de impuestos', 50.00, 'monthly', TRUE, TRUE
    WHERE NOT EXISTS (SELECT 1 FROM services WHERE service_name = 'Declaración SAT');

    INSERT INTO services (service_name, description, default_price, recurrence_type, is_active, is_global)
    SELECT 'Factura Electrónica', 'Gestión de facturación electrónica', 30.00, 'monthly', TRUE, TRUE
    WHERE NOT EXISTS (SELECT 1 FROM services WHERE service_name = 'Factura Electrónica');

    INSERT INTO services (service_name, description, default_price, recurrence_type, is_active, is_global)
    SELECT 'Libros al Día', 'Actualización de libros contables', 100.00, 'custom', TRUE, TRUE
    WHERE NOT EXISTS (SELECT 1 FROM services WHERE service_name = 'Libros al Día');

    INSERT INTO services (service_name, description, default_price, recurrence_type, is_active, is_global)
    SELECT 'Rectificador', 'Rectificación de declaraciones', 75.00, 'one_time', TRUE, TRUE
    WHERE NOT EXISTS (SELECT 1 FROM services WHERE service_name = 'Rectificador');

    -- ============================================
    -- 10. Actualizar workspace_id de servicios
    -- ============================================
    UPDATE services SET workspace_id = (SELECT id FROM workspaces WHERE slug = 'general' LIMIT 1)
    WHERE workspace_id IS NULL;

    SELECT 'Datos iniciales insertados correctamente' AS status;

EOSQL

echo "Datos insertados en $db"

echo ""
echo "==========================================="
echo "DATOS INICIALES COMPLETADOS"
echo "==========================================="
echo ""
echo "Credenciales de acceso:"
echo "  Email: admin@sat.com"
echo "  Password: password123"
echo "==========================================="
