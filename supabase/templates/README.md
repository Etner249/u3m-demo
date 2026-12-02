# Plantillas de correo de Supabase Auth — U3M

HTML de correo (tablas + CSS inline, botón VML para Outlook) con las variables oficiales de Supabase Auth.

| Archivo | Plantilla en Supabase | Variables |
|---|---|---|
| confirmation.html | Confirm signup | `{{ .ConfirmationURL }}`, `{{ .SiteURL }}` |
| recovery.html | Reset password | `{{ .ConfirmationURL }}` |
| email_change.html | Change email address | `{{ .ConfirmationURL }}`, `{{ .Email }}`, `{{ .NewEmail }}` |
| invite.html | Invite user | `{{ .ConfirmationURL }}` |
| magic_link.html | Magic link | `{{ .ConfirmationURL }}` |
| reauthentication.html | Reauthentication | `{{ .Token }}` |
| password_changed_notification.html | Password changed (aviso de seguridad) | `{{ .Email }}`, `{{ .SiteURL }}` |

- Regenerar: `python3 build.py` (escribe `dist/`); validar: `python3 validate.py`.
- Logotipo: `product-public/site/email/u3m-logo.png` en Supabase Storage (URL pública HTTPS).
- Asuntos y contenido: `templates.json`.
