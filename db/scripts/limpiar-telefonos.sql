-- Limpieza de teléfonos inválidos en reportes (producción y local).
--
-- Reglas:
--   1) BASURA: campos con letras (direcciones/nombres) y menos de 10 dígitos
--      -> se ponen en NULL.
--   2) VARIOS NÚMEROS PEGADOS: dos o más teléfonos concatenados (>= 20 dígitos,
--      empiezan por 3) -> se conserva el primer móvil colombiano de 10 dígitos.
--
-- NO toca (se dejan para revisión humana):
--   - internacionales válidos (+33, +51, +56, +1, +34, +54…) -> no son Colombia.
--   - errores de dígitos (9 u 11 dígitos) -> no se pueden corregir automático.
--
-- Ejecutar contra la base destino. Es idempotente en lo esencial.

BEGIN;

-- 1) Basura -> NULL
UPDATE contactos     SET telefono = NULL
  WHERE telefono ~ '[A-Za-z]' AND length(regexp_replace(telefono, '[^0-9]', '', 'g')) < 10;
UPDATE necesidades   SET telefono_reporta = NULL
  WHERE telefono_reporta ~ '[A-Za-z]' AND length(regexp_replace(telefono_reporta, '[^0-9]', '', 'g')) < 10;
UPDATE necesidades   SET responsable_telefono = NULL
  WHERE responsable_telefono ~ '[A-Za-z]' AND length(regexp_replace(responsable_telefono, '[^0-9]', '', 'g')) < 10;
UPDATE ofrecimientos SET telefono_ofrece = NULL
  WHERE telefono_ofrece ~ '[A-Za-z]' AND length(regexp_replace(telefono_ofrece, '[^0-9]', '', 'g')) < 10;
UPDATE reportes_danos SET telefono_reporta = NULL
  WHERE telefono_reporta ~ '[A-Za-z]' AND length(regexp_replace(telefono_reporta, '[^0-9]', '', 'g')) < 10;
UPDATE mascotas_perdidas SET telefono_reporta = NULL
  WHERE telefono_reporta ~ '[A-Za-z]' AND length(regexp_replace(telefono_reporta, '[^0-9]', '', 'g')) < 10;
UPDATE viviendas SET telefono_ofrece = NULL
  WHERE telefono_ofrece ~ '[A-Za-z]' AND length(regexp_replace(telefono_ofrece, '[^0-9]', '', 'g')) < 10;

-- 2) Varios números pegados -> primer móvil válido
UPDATE contactos     SET telefono = substring(regexp_replace(telefono, '[^0-9]', '', 'g') from '3[0-9]{9}')
  WHERE regexp_replace(coalesce(telefono, ''), '[^0-9]', '', 'g') ~ '^3[0-9]{19,}';
UPDATE necesidades   SET telefono_reporta = substring(regexp_replace(telefono_reporta, '[^0-9]', '', 'g') from '3[0-9]{9}')
  WHERE regexp_replace(coalesce(telefono_reporta, ''), '[^0-9]', '', 'g') ~ '^3[0-9]{19,}';
UPDATE ofrecimientos SET telefono_ofrece = substring(regexp_replace(telefono_ofrece, '[^0-9]', '', 'g') from '3[0-9]{9}')
  WHERE regexp_replace(coalesce(telefono_ofrece, ''), '[^0-9]', '', 'g') ~ '^3[0-9]{19,}';
UPDATE reportes_danos SET telefono_reporta = substring(regexp_replace(telefono_reporta, '[^0-9]', '', 'g') from '3[0-9]{9}')
  WHERE regexp_replace(coalesce(telefono_reporta, ''), '[^0-9]', '', 'g') ~ '^3[0-9]{19,}';
UPDATE mascotas_perdidas SET telefono_reporta = substring(regexp_replace(telefono_reporta, '[^0-9]', '', 'g') from '3[0-9]{9}')
  WHERE regexp_replace(coalesce(telefono_reporta, ''), '[^0-9]', '', 'g') ~ '^3[0-9]{19,}';
UPDATE viviendas SET telefono_ofrece = substring(regexp_replace(telefono_ofrece, '[^0-9]', '', 'g') from '3[0-9]{9}')
  WHERE regexp_replace(coalesce(telefono_ofrece, ''), '[^0-9]', '', 'g') ~ '^3[0-9]{19,}';

COMMIT;
