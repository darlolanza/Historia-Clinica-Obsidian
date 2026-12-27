# Historia Clínica para Obsidian

Complemento independiente, en español, para organizar información de salud en notas Markdown locales. Versión inicial 1.0.0. Responsable: Darío Lanza.

Basado en [HealthDeck](https://github.com/fjordor-dev/healthdeck) de fjordor-dev, con licencia MIT y atribución conservada en LICENSE. Este proyecto no está afiliado al complemento original.

## Funciones

- Consultas, epicrisis, estudios, resultados de laboratorio, medicación y síntomas.
- Seguimiento mediante condiciones configurables.
- Clasificación CIE-10 local por código, descripción y algunos sinónimos, con múltiples códigos y estados de verificación.
- Edición de los cuatro campos YAML cie10, cie10_descripcion, cie10_estado y cie10_fuente.
- Interfaz en español y adaptaciones para el teclado móvil.

La clasificación es auxiliar; no diagnostica ni sustituye una evaluación profesional. El catálogo de referencia no equivale a una edición argentina vigente verificada.

## Instalación manual

1. En tu bóveda, creá la carpeta .obsidian/plugins/historia-clinica/.
2. Copiá main.js, styles.css, manifest.json y LICENSE a esa carpeta.
3. Si ya usabas una versión privada de Historia Clínica, conservá tu data.json y cie10-catalogo.json locales. Si no tenés el catálogo, seguí la sección siguiente.
4. Desactivá HealthDeck si está instalado, reiniciá Obsidian y activá Historia Clínica en Complementos de la comunidad.
5. Configurá la carpeta de salud desde los ajustes del complemento. Revisá los permisos y respaldá tus notas antes de editar registros.

## Catálogo CIE-10 local

El catálogo utilizado se deriva de [Open Data Salud (Colombia)](https://github.com/proyais/openDataSalud), cuyo README indica libre uso, pero no se encontró una licencia explícita de redistribución. Por ello este repositorio público no incluye el archivo de datos ni lo cubre con la licencia MIT del código.

Descargá el CSV original desde https://github.com/proyais/openDataSalud/blob/master/cie10/catalogo.csv mediante la opción Raw/Download y ejecutá, con Python 3:

```sh
python3 scripts/generar_catalogo.py catalogo.csv cie10-catalogo.json
```

El script funciona sin conexiones de red. Copiá el JSON resultante a la carpeta del complemento. Comprueba el formato y conserva la huella de origen; normaliza el punto de subcategorías y retira la X de relleno cuando representa una categoría de tres caracteres. La fuente puede cambiar con el tiempo; verificá la edición que corresponda a tu jurisdicción.

## Privacidad

El código no incluye historias clínicas, notas, adjuntos ni configuraciones personales. Conservá data.json y las notas únicamente en tu bóveda privada. No publiques archivos clínicos ni versiones de respaldo. La búsqueda en el catálogo funciona localmente, sin enviar consultas clínicas a servicios externos.

## Actualizaciones

El identificador historia-clinica es independiente de HealthDeck. Para actualizar manualmente, conservá data.json y el catálogo local, respaldá la carpeta del complemento y reemplazá main.js, styles.css y manifest.json por versiones del mismo lanzamiento. Reiniciá Obsidian. Las actualizaciones del complemento original no deben reemplazar estos archivos.

La versión 1.0.0 corresponde a una copia del código personalizado existente. Todavía no se dispone de un actualizador automático ni de una publicación en el catálogo de complementos de Obsidian. La validación real en Android y escritorio sigue pendiente.

## Licencia

Código MIT; véase LICENSE. Copyright original: fjordor-dev. El catálogo de datos es independiente de esta licencia.
