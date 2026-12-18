# Gastos TC

App para el celular que muestra cuánto llevas gastado con la tarjeta de crédito en el ciclo de facturación actual. También muestra lo que queda por categoría, las cuotas pendientes y los gastos fijos. Lee sola los estados de cuenta de Santander que llegan a tu Gmail.

- **La app** (lo que se ve en el celular) se publica gratis con GitHub Pages desde la carpeta `docs/`.
- **Los datos** quedan en una Hoja de Google tuya. Un script de Google en esa hoja hace tres cosas:
  - revisa Gmail cada 15 minutos (correos de IFTTT y estados de cuenta);
  - entrega los datos a la app;
  - manda un correo cuando una categoría llega al 80 % o al 100 % de su límite.
- **Los PDF nunca se suben a GitHub.** Se abren en el mismo celular con la clave que guardes ahí, y esa clave no sale del teléfono.

---

## 1. Servidor de Google (una sola vez, unos 10 minutos)

1. Con la sesión de Google de la cuenta que recibe los correos de Santander y de IFTTT, crea una Hoja de cálculo nueva en Google Drive. Ponle por nombre **Gastos TC**. Las alertas se envían a esa misma cuenta, salvo que pongas otros correos en Ajustes.
2. Abre el menú **Extensiones → Apps Script**.
3. Muestra el archivo de configuración:
   1. Entra a ⚙️ **Configuración del proyecto**.
   2. Marca **Mostrar el archivo de manifiesto "appsscript.json" en el editor**.
4. En el editor:
   1. Abre `appsscript.json` y reemplaza todo su contenido por el de [apps-script/appsscript.json](apps-script/appsscript.json).
   2. Abre `Código.gs` y reemplaza todo su contenido por el de [apps-script/Code.gs](apps-script/Code.gs).
   3. Guarda con 💾.
5. Elige la función **`instalar`** arriba y pulsa **▶ Ejecutar**.
   1. Google pedirá permisos. Entra a *Revisar permisos*, elige tu cuenta y luego *Configuración avanzada → Ir a Gastos TC (no seguro)* → **Permitir**. El aviso aparece porque el script es tuyo y no está verificado por Google.
   2. Al terminar, el **Registro de ejecución** muestra la **clave de la app**. Cópiala.
6. Publica el servidor:
   1. Pulsa **Implementar → Nueva implementación**.
   2. En ⚙️ *Tipo*, elige **Aplicación web**.
   3. Usa estas opciones: *Ejecutar como*: **Yo**. *Quién tiene acceso*: **Cualquier persona**.
   4. Pulsa **Implementar** y copia la **URL de la aplicación web**. Termina en `/exec`.

> "Cualquier persona" solo significa que la dirección se puede llamar desde el celular sin iniciar sesión en Google. Sin la clave de la app, el servidor no entrega ni guarda nada.

Para ver la clave de nuevo más adelante, ejecuta la función `verClave`.

**Si cambias `Code.gs` más adelante:** ve a *Implementar → Gestionar implementaciones → ✏️ → Versión: Nueva versión → Implementar*. Así la misma URL sigue funcionando.

## 2. Publicar la app en GitHub (una sola vez)

1. Abre **GitHub Desktop**.
2. Elige **File → Add local repository** y selecciona la carpeta `D:\MEGA\Gastos TC`.
   1. Si dice que no es un repositorio, pulsa **create a repository** y luego **Create repository**.
3. Haz el primer commit:
   1. Revisa que la lista de cambios **no** incluya ningún `.pdf` ni la carpeta `dev/`. El archivo `.gitignore` ya los deja fuera.
   2. Escribe un resumen, por ejemplo "Primera versión", y pulsa **Commit to main**.
4. Pulsa **Publish repository**.
   1. Desmarca *Keep this code private*. GitHub Pages gratis necesita que el repositorio sea público, y el repositorio solo tiene código, no tus datos.
5. En github.com, abre el repositorio y entra a **Settings → Pages**.
   1. En *Source* elige **Deploy from a branch**.
   2. En *Branch* elige **main** y la carpeta **/docs**. Guarda con **Save**.
6. Espera uno o dos minutos. La app queda en `https://TU-USUARIO.github.io/NOMBRE-DEL-REPO/`.

## 3. Instalar en tu celular

1. Abre la dirección de la app en Chrome.
2. En la pantalla de conexión:
   1. Pega la **URL del servidor** y la **clave de la app**.
   2. Escribe tu nombre.
   3. Pulsa **Conectar**.
3. Usa el menú ⋮ → **Agregar a la pantalla principal**. Desde ahí se abre como una app.
4. En **Ajustes → Este teléfono**, guarda la **clave de los PDF**: tu RUT sin dígito verificador, sin puntos ni guion. Con eso la app lee sola los estados de cuenta que vayan llegando.
5. En **Ajustes** también puedes:
   - ponerle nombre a cada tarjeta (por ejemplo "Titular" y "Adicional");
   - definir el límite mensual de cada categoría;
   - agregar los correos que reciben las alertas.

## 4. Instalar en el celular de tu esposa

1. En tu celular, entra a **Ajustes → Copiar enlace de configuración**.
2. Envíale ese enlace **por un canal privado** (WhatsApp directo, por ejemplo), porque incluye la clave de la app.
3. Ella lo abre en Chrome, agrega la app a la pantalla principal y escribe su nombre en Ajustes.
4. Si ella también quiere que su teléfono lea los PDF, guarda la misma clave de los PDF en su Ajustes. Basta con que un teléfono lea cada estado de cuenta: el resultado queda en la Hoja y lo ven los dos.

## Otras tarjetas

La app también lee los estados de cuenta en pesos de **Cencosud Scotiabank**, **Visa Scotiabank** y **CMR Falabella**. El servidor busca sus correos en el Gmail donde está instalado:

| Tarjeta | Remitente |
|---|---|
| Santander | mensajeria@santander.cl |
| Cencosud Scotiabank | notificaciones@cencosudscotiabank.cl |
| Visa Scotiabank | scotiabank@eeccdigital.cl |
| CMR Falabella | EstadodeCuenta@cmr.cl |

- Todas las tarjetas se suman en el **ciclo de Santander**. Las compras de las otras tarjetas cuentan según su fecha, y sus cuotas se cobran en el ciclo de Santander donde cae el cierre de ese banco.
- Si un banco usa otra clave para sus PDF, escribe todas las claves en **Ajustes → Clave de los PDF**, separadas por coma.
- Si los estados de cuenta de una tarjeta llegan a **otro Gmail**, crea en ese Gmail un filtro que los reenvíe a la cuenta del servidor. El reenvío automático mantiene el remitente original. Los estados de cuenta anteriores se pueden subir a mano con **Subir PDF**.

## Cómo se calcula

- **El ciclo** va desde el día de cierre anterior hasta el día antes del cierre siguiente. Las fechas de cierre se toman de los estados de cuenta (el banco a veces las mueve). Para los ciclos que aún no tienen estado de cuenta, se usa el mismo día del último cierre conocido.
- **Las compras** llegan por dos caminos:
  - durante el mes, por IFTTT (notificación de Santander → correo);
  - al cierre, desde el estado de cuenta.

  Cuando llega el estado de cuenta, la app:
  - marca las compras que ya tenía;
  - agrega las que IFTTT no alcanzó a capturar;
  - actualiza las compras en cuotas: cuántas son, el valor de cada cuota y en qué cuota va.
- **La proyección al cierre** toma tu ritmo diario de gasto variable y le suma los gastos fijos que aún no se pagan.
- **Al guardar** una compra con "Recordar categoría para este comercio", las próximas compras de ese comercio se clasifican solas.

## Archivos

| Carpeta | Contenido |
|---|---|
| `docs/` | La app (HTML, CSS, JS, íconos). Es lo único que publica GitHub Pages. |
| `apps-script/` | El servidor para la Hoja de Google. Se copia a mano en Apps Script. |
| `dev/` | Pruebas locales (no se sube a GitHub). |
