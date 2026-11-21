-- Conteo de teléfonos que tocaría limpiar (solo lectura).
\echo '== basura (letras y <10 digitos) =='
SELECT 'contactos' t, count(*) FROM contactos WHERE telefono ~ '[A-Za-z]' AND length(regexp_replace(telefono, '[^0-9]', '', 'g')) < 10
UNION ALL SELECT 'necesidades.telefono_reporta', count(*) FROM necesidades WHERE telefono_reporta ~ '[A-Za-z]' AND length(regexp_replace(telefono_reporta, '[^0-9]', '', 'g')) < 10
UNION ALL SELECT 'necesidades.responsable_telefono', count(*) FROM necesidades WHERE responsable_telefono ~ '[A-Za-z]' AND length(regexp_replace(responsable_telefono, '[^0-9]', '', 'g')) < 10
UNION ALL SELECT 'ofrecimientos', count(*) FROM ofrecimientos WHERE telefono_ofrece ~ '[A-Za-z]' AND length(regexp_replace(telefono_ofrece, '[^0-9]', '', 'g')) < 10
UNION ALL SELECT 'reportes_danos', count(*) FROM reportes_danos WHERE telefono_reporta ~ '[A-Za-z]' AND length(regexp_replace(telefono_reporta, '[^0-9]', '', 'g')) < 10
UNION ALL SELECT 'mascotas_perdidas', count(*) FROM mascotas_perdidas WHERE telefono_reporta ~ '[A-Za-z]' AND length(regexp_replace(telefono_reporta, '[^0-9]', '', 'g')) < 10
UNION ALL SELECT 'viviendas', count(*) FROM viviendas WHERE telefono_ofrece ~ '[A-Za-z]' AND length(regexp_replace(telefono_ofrece, '[^0-9]', '', 'g')) < 10;

\echo '== varios numeros pegados (>=20 digitos empezando por 3) =='
SELECT 'contactos' t, count(*) FROM contactos WHERE regexp_replace(coalesce(telefono, ''), '[^0-9]', '', 'g') ~ '^3[0-9]{19,}'
UNION ALL SELECT 'necesidades', count(*) FROM necesidades WHERE regexp_replace(coalesce(telefono_reporta, ''), '[^0-9]', '', 'g') ~ '^3[0-9]{19,}'
UNION ALL SELECT 'ofrecimientos', count(*) FROM ofrecimientos WHERE regexp_replace(coalesce(telefono_ofrece, ''), '[^0-9]', '', 'g') ~ '^3[0-9]{19,}'
UNION ALL SELECT 'reportes_danos', count(*) FROM reportes_danos WHERE regexp_replace(coalesce(telefono_reporta, ''), '[^0-9]', '', 'g') ~ '^3[0-9]{19,}'
UNION ALL SELECT 'mascotas_perdidas', count(*) FROM mascotas_perdidas WHERE regexp_replace(coalesce(telefono_reporta, ''), '[^0-9]', '', 'g') ~ '^3[0-9]{19,}'
UNION ALL SELECT 'viviendas', count(*) FROM viviendas WHERE regexp_replace(coalesce(telefono_ofrece, ''), '[^0-9]', '', 'g') ~ '^3[0-9]{19,}';
