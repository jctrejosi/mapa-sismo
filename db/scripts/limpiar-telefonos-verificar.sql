\echo '== contactos limpiados =='
SELECT c.id, coalesce(c.telefono, '(null)') AS despues
FROM contactos c
JOIN _backup_telefonos_20261121 b ON b.tabla = 'contactos' AND b.id = c.id
ORDER BY c.id;

\echo '== ofrecimientos limpiados =='
SELECT o.id, coalesce(o.telefono_ofrece, '(null)') AS despues
FROM ofrecimientos o
JOIN _backup_telefonos_20261121 b ON b.tabla = 'ofrecimientos' AND b.id = o.id
ORDER BY o.id;

\echo '== necesidades limpiadas =='
SELECT n.id, coalesce(n.telefono_reporta, '(null)') AS despues
FROM necesidades n
JOIN _backup_telefonos_20261121 b ON b.tabla = 'necesidades.reporta' AND b.id = n.id
ORDER BY n.id;
