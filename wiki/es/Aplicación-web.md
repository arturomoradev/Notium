[English](Web-App) | **Español**

# Aplicación web

Notium Web es la misma interfaz funcionando en el navegador, sin instalar nada. Se conecta a tu servidor de [[Sincronización en la nube]] como un dispositivo más: lo que edites en la web llega al PC y al móvil en su siguiente sincronización.

## Despliegue

La web es un segundo Worker (`server/notium-web`) que sirve los archivos estáticos y reenvía `/sync/*` a tu Worker de sincronización.

Preparación (una sola vez):

```bash
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130 --locked
```

Después compila y despliega:

```bash
npm run cloud:deploy:web
```

**Protégela con Cloudflare Access.** En el panel de Cloudflare ve a **Workers & Pages → notium-web → Settings → Domains & Routes**, activa Access en la ruta `workers.dev` y permite solo tu email. **No** pongas Access en el Worker de sincronización, o las apps de escritorio y móvil no podrán conectarse.

## Iniciar sesión

Escribe tu token de autenticación y el ID del Vault. Marca **Recordar en este dispositivo** para guardar la sesión y una copia de las notas en el navegador (IndexedDB); si no, todo se borra al cerrar la pestaña.

## Qué funciona

Editar, crear, borrar, buscar, sugerencias de `[[`, backlinks, reparar enlaces, adjuntos, renombrar y mover notas y carpetas, y la papelera compartida.

## Todavía no disponible

- Borrar carpetas o moverlas a otro Vault
- Varios Vaults
- Alias del frontmatter al resolver enlaces
- Fusionar en el navegador (una edición web en conflicto la fusiona el siguiente dispositivo nativo que sincronice)
