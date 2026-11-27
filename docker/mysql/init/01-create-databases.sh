#!/bin/bash
# ============================================
# Script de inicialización de bases de datos
# Se ejecuta solo la primera vez que inicia MySQL
# ============================================

set -e

echo "==========================================="
echo "Preparando base de datos (instancia aislada)..."
echo "==========================================="

# La base principal (MYSQL_DATABASE) ya la crea la imagen de MariaDB automáticamente.
mysql -u root -p"$MYSQL_ROOT_PASSWORD" <<-EOSQL
    GRANT ALL PRIVILEGES ON \`$MYSQL_DATABASE\`.* TO '$MYSQL_USER'@'%';
    FLUSH PRIVILEGES;

    SELECT 'Base de datos lista' AS status;
EOSQL

echo "Base de datos lista!"
