[English](FAQ) | **Español**

# Preguntas frecuentes

**¿Dónde se guardan mis notas?**
En la carpeta de tu Vault, como archivos `.md` normales. Los adjuntos están en `attachments/`. El índice y los datos de sincronización de Notium están en la carpeta oculta `.app/`.

**¿Puedo abrir mi Vault de Obsidian?**
Sí, en escritorio abre la carpeta como Vault. Notium usa la misma sintaxis de wikilinks, incrustaciones, etiquetas y callouts. Los plugins y ajustes de Obsidian se ignoran.

**¿Necesito una cuenta?**
No. Notium funciona sin conexión. La sincronización usa un servidor que despliegas tú (ver [[Sincronización en la nube]]).

**¿La sincronización tiene cifrado de extremo a extremo?**
No. El tráfico va por HTTPS y cada petición necesita tu token, pero las notas se guardan legibles en tu propia cuenta de Cloudflare.

**Una nota aparece dos veces, una marcada como conflicto.**
Dos dispositivos editaron las mismas líneas antes de sincronizar. Abre las dos, quédate con lo que quieras y borra la copia. Los conflictos aparecen en el panel derecho.

**La búsqueda o los enlaces no están bien.**
Usa **Ajustes → General → Reconstruir índice**.

**¿Puedo sincronizar con Dropbox, Syncthing o Git?**
En escritorio, sí: el Vault es una carpeta normal y los cambios externos se detectan. No sincronices la carpeta `.app/` entre dispositivos y no combines una herramienta de sincronización de archivos con la sincronización en la nube en el mismo Vault.

**¿Cómo informo de un error o pido una función?**
Abre un [issue](https://github.com/arturomoradev/notium/issues).
