-- Respaldo de los valores de teléfono antes de limpiar (idempotente).
DROP TABLE IF EXISTS _backup_telefonos_20261121;
CREATE TABLE _backup_telefonos_20261121 AS
SELECT 'contactos' AS tabla, id, telefono AS valor FROM contactos
 WHERE telefono ~ '[A-Za-z]' AND length(regexp_replace(telefono, '[^0-9]', '', 'g')) < 10
    OR regexp_replace(coalesce(telefono, ''), '[^0-9]', '', 'g') ~ '^3[0-9]{19,}'
UNION ALL
SELECT 'necesidades.reporta', id, telefono_reporta FROM necesidades
 WHERE telefono_reporta ~ '[A-Za-z]' AND length(regexp_replace(telefono_reporta, '[^0-9]', '', 'g')) < 10
    OR regexp_replace(coalesce(telefono_reporta, ''), '[^0-9]', '', 'g') ~ '^3[0-9]{19,}'
UNION ALL
SELECT 'ofrecimientos', id, telefono_ofrece FROM ofrecimientos
 WHERE telefono_ofrece ~ '[A-Za-z]' AND length(regexp_replace(telefono_ofrece, '[^0-9]', '', 'g')) < 10
    OR regexp_replace(coalesce(telefono_ofrece, ''), '[^0-9]', '', 'g') ~ '^3[0-9]{19,}';
SELECT tabla, count(*) FROM _backup_telefonos_20261121 GROUP BY tabla;
