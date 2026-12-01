-- Base de dados de teste isolada (apenas ambiente local Docker).
CREATE DATABASE IF NOT EXISTS pm2_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
GRANT ALL ON pm2_test.* TO 'pm2'@'%';
GRANT CREATE, DROP, ALTER, REFERENCES, INDEX ON *.* TO 'pm2'@'%';
