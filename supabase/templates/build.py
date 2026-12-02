"""Genera las plantillas de correo de Supabase Auth para U3M (HTML de correo: tablas + CSS inline).

Variables oficiales de Supabase Auth usadas: {{ .ConfirmationURL }}, {{ .Token }}, {{ .Email }},
{{ .NewEmail }}, {{ .SiteURL }}. No se reescriben ni se envuelven los enlaces de autenticación.
"""
import json, os, re, sys

LOGO = sys.argv[1] if len(sys.argv) > 1 else "https://ncitkqnhgvemawstrhub.supabase.co/storage/v1/object/public/product-public/site/email/u3m-logo.png"
OUT = os.path.dirname(os.path.abspath(__file__))

RED, RED2, INK, SOFT, MUTE, LINE, CARD, BG = "#e10600", "#ff3b30", "#f5f5f5", "#d4d4d4", "#a3a3a3", "#262626", "#111111", "#050505"
FONT = "'Helvetica Neue',Helvetica,Arial,sans-serif"
MONO = "'SFMono-Regular',Menlo,Consolas,'Courier New',monospace"

# Ecualizador decorativo hecho con celdas de tabla (se ve aunque se bloqueen las imágenes).
EQ_HEIGHTS = [6, 12, 20, 10, 26, 16, 32, 22, 12, 28, 18, 8, 24, 34, 20, 10, 28, 14, 30, 18, 8, 22, 12, 6]


def equalizer():
    cells = []
    for i, h in enumerate(EQ_HEIGHTS):
        color = RED if h >= 26 else ("#5a0a08" if h >= 16 else "#2b2b2b")
        cells.append(
            f'<td valign="bottom" style="padding:0 2px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>'
            f'<td width="4" height="{h}" bgcolor="{color}" style="width:4px;height:{h}px;background-color:{color};border-radius:2px;font-size:0;line-height:0;">&nbsp;</td>'
            f'</tr></table></td>')
    return ('<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:0 auto;"><tr>'
            + "".join(cells) + "</tr></table>")


def button(url, label):
    # Botón «a prueba de balas»: VML para Outlook de escritorio, enlace con estilos para el resto.
    return f'''<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" class="btn-wrap" style="margin:0 auto;">
<tr><td align="center" bgcolor="{RED}" style="border-radius:14px;background-color:{RED};">
<!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="{url}" style="height:56px;v-text-anchor:middle;width:320px;" arcsize="25%" stroke="f" fillcolor="{RED}"><w:anchorlock/><center style="color:#ffffff;font-family:Arial,sans-serif;font-size:15px;font-weight:bold;letter-spacing:1px;">{label}</center></v:roundrect><![endif]-->
<!--[if !mso]><!-- --><a href="{url}" target="_blank" class="btn" style="display:inline-block;padding:18px 40px;font-family:{FONT};font-size:15px;font-weight:800;letter-spacing:1.5px;line-height:20px;color:#ffffff;text-decoration:none;text-transform:uppercase;border-radius:14px;background-color:{RED};mso-hide:all;">{label}&nbsp;&rarr;</a><!--<![endif]-->
</td></tr></table>'''


def code_box(token):
    return f'''<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:0 auto;">
<tr><td align="center" class="code" bgcolor="#0a0a0a" style="padding:16px 22px;border:1px solid {RED};border-radius:14px;background-color:#0a0a0a;font-family:{MONO};font-size:28px;font-weight:700;letter-spacing:6px;color:#ffffff;white-space:nowrap;">{token}</td></tr></table>'''


def divider():
    return f'''<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="40" height="2" bgcolor="{RED}" style="width:40px;height:2px;background-color:{RED};font-size:0;line-height:0;">&nbsp;</td>
<td height="2" bgcolor="{LINE}" style="height:2px;background-color:{LINE};font-size:0;line-height:0;">&nbsp;</td></tr></table>'''


def email(t):
    p = lambda txt, color=SOFT, size=16, mt=0: f'<p style="margin:{mt}px 0 0;font-family:{FONT};font-size:{size}px;line-height:1.6;color:{color};">{txt}</p>'
    paragraphs = "".join(p(x, mt=14 if i else 18) for i, x in enumerate(t["body"]))
    action = button(t["url"], t["cta"]) if t.get("cta") else code_box("{{ .Token }}")
    fallback = ""
    if t.get("cta") and t.get("fallback", True):
        fallback = f'''<tr><td class="px" style="padding:0 48px 8px;">
{p("¿El botón no funciona? Copia y pega este enlace en tu navegador:", MUTE, 13)}
<p style="margin:8px 0 0;font-family:{MONO};font-size:12px;line-height:1.5;word-break:break-all;"><a href="{t["url"]}" target="_blank" style="color:{RED2};text-decoration:underline;word-break:break-all;">{t["url"]}</a></p>
</td></tr>'''
    note = t.get("note", "")
    expiry = f'{p(t["expiry"], MUTE, 13, 18)}' if t.get("expiry") else ""
    return f'''<!DOCTYPE html>
<html lang="es" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<meta name="color-scheme" content="dark">
<meta name="supported-color-schemes" content="dark">
<title>{t["subject_plain"]}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>
  :root {{ color-scheme: dark; supported-color-schemes: dark; }}
  body {{ margin:0; padding:0; }}
  a[x-apple-data-detectors] {{ color:inherit !important; text-decoration:none !important; }}
  @media only screen and (max-width:620px) {{
    .container {{ width:100% !important; }}
    .px {{ padding-left:24px !important; padding-right:24px !important; }}
    .h1 {{ font-size:28px !important; }}
    .btn-wrap, .btn-wrap td {{ width:100% !important; }}
    .btn {{ display:block !important; padding:18px 12px !important; text-align:center !important; }}
    .code {{ font-size:24px !important; letter-spacing:4px !important; padding:14px 16px !important; }}
  }}
</style>
</head>
<body style="margin:0;padding:0;background-color:{BG};" bgcolor="{BG}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:{BG};">{t["preheader"]}&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="{BG}" style="background-color:{BG};">
<tr><td align="center" style="padding:32px 12px;">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" align="center"><tr><td><![endif]-->
<table role="presentation" class="container" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="{CARD}" style="width:100%;max-width:600px;background-color:{CARD};border:1px solid {LINE};border-radius:22px;">
  <tr><td height="4" bgcolor="{RED}" style="height:4px;background-color:{RED};border-radius:22px 22px 0 0;font-size:0;line-height:0;">&nbsp;</td></tr>
  <tr><td align="center" bgcolor="#0a0a0a" style="padding:34px 24px 22px;background-color:#0a0a0a;">
    <a href="{{{{ .SiteURL }}}}" target="_blank" style="text-decoration:none;">
      <img src="{LOGO}" width="154" height="70" alt="U3M" style="display:block;width:154px;height:70px;border:0;outline:none;font-family:{FONT};font-size:34px;font-weight:900;letter-spacing:2px;line-height:70px;color:#ffffff;text-align:center;background-color:#0a0a0a;">
    </a>
    <div style="height:22px;line-height:22px;font-size:0;">&nbsp;</div>
    {equalizer()}
  </td></tr>
  <tr><td class="px" style="padding:38px 48px 0;">
    <p style="margin:0;font-family:{MONO};font-size:12px;font-weight:700;letter-spacing:3px;text-transform:uppercase;color:{RED2};">{t["eyebrow"]}</p>
    <h1 class="h1" style="margin:12px 0 0;font-family:{FONT};font-size:34px;font-weight:900;line-height:1.1;letter-spacing:-0.5px;color:#ffffff;">{t["title"]}</h1>
    {paragraphs}
  </td></tr>
  <tr><td class="px" align="center" style="padding:30px 48px 6px;">{action}{expiry}</td></tr>
  {fallback}
  <tr><td class="px" style="padding:26px 48px 0;">{divider()}</td></tr>
  <tr><td class="px" style="padding:22px 48px 34px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
      <td width="4" bgcolor="{RED}" style="width:4px;background-color:{RED};border-radius:2px;font-size:0;line-height:0;">&nbsp;</td>
      <td style="padding:2px 0 2px 14px;font-family:{FONT};font-size:13px;line-height:1.6;color:{MUTE};"><strong style="color:{SOFT};">Seguridad:</strong> {t["security"]}{(" " + note) if note else ""}</td>
    </tr></table>
  </td></tr>
  <tr><td align="center" bgcolor="#0a0a0a" style="padding:26px 24px 30px;background-color:#0a0a0a;border-top:1px solid {LINE};border-radius:0 0 22px 22px;">
    <p style="margin:0;font-family:{FONT};font-size:13px;font-weight:900;letter-spacing:3px;color:#ffffff;">U3M <span style="color:{RED};">&#9632;</span> URBANO BEAT MAKER</p>
    <p style="margin:8px 0 0;font-family:{FONT};font-size:12px;line-height:1.6;color:{MUTE};">Herramientas sonoras para gente que termina canciones.</p>
    <p style="margin:14px 0 0;font-family:{FONT};font-size:12px;line-height:1.6;"><a href="{{{{ .SiteURL }}}}" target="_blank" style="color:{SOFT};text-decoration:none;font-weight:700;">Visitar la tienda</a></p>
    <p style="margin:14px 0 0;font-family:{FONT};font-size:11px;line-height:1.6;color:#6b6b6b;">Recibiste este correo automático porque se realizó una acción con tu cuenta en U3M.<br>Por favor, no respondas a este mensaje.</p>
  </td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body>
</html>'''


C = "{{ .ConfirmationURL }}"
TEMPLATES = {
    "confirmation": dict(
        label="1. Confirmación de registro", subject="¡Bienvenido a U3M! Confirma tu correo", subject_plain="¡Bienvenido a U3M! Confirma tu correo",
        preheader="Confirma tu dirección de correo para activar tu cuenta en U3M.",
        eyebrow="Confirmación de cuenta", title="¡Bienvenido a U3M!",
        body=["Gracias por crear tu cuenta. Estamos encantados de tenerte con nosotros.",
              "Para completar tu registro y comenzar a disfrutar de nuestra plataforma, confirma tu dirección de correo electrónico."],
        cta="Confirmar mi correo", url=C, expiry="El enlace caduca en 1 hora.",
        security="si no creaste esta cuenta, puedes ignorar este correo."),
    "recovery": dict(
        label="2. Recuperación de contraseña", subject="Restablece tu contraseña de U3M", subject_plain="Restablece tu contraseña de U3M",
        preheader="Usa este enlace para crear una nueva contraseña en U3M.",
        eyebrow="Recuperar acceso", title="Restablece tu contraseña",
        body=["Recibimos una solicitud para restablecer la contraseña de tu cuenta en U3M.",
              "Haz clic en el botón para crear una nueva contraseña. Por seguridad, el enlace solo puede usarse una vez."],
        cta="Crear nueva contraseña", url=C, expiry="El enlace caduca en 1 hora.",
        security="si no solicitaste este cambio, ignora este correo: tu contraseña actual seguirá funcionando."),
    "email_change": dict(
        label="3. Cambio de correo electrónico", subject="Confirma tu nuevo correo en U3M", subject_plain="Confirma tu nuevo correo en U3M",
        preheader="Confirma el cambio de correo de tu cuenta en U3M.",
        eyebrow="Cambio de correo", title="Confirma tu nuevo correo",
        body=["Recibimos una solicitud para cambiar el correo de tu cuenta en U3M:",
              '<span style="color:#a3a3a3;">De:</span> <strong style="color:#ffffff;">{{ .Email }}</strong><br><span style="color:#a3a3a3;">A:</span> <strong style="color:#ffffff;">{{ .NewEmail }}</strong>',
              "Confirma el cambio para empezar a usar tu nueva dirección."],
        cta="Confirmar cambio de correo", url=C, expiry="El enlace caduca en 1 hora.",
        security="si no pediste este cambio, no confirmes y cambia tu contraseña desde Mi cuenta."),
    "invite": dict(
        label="4. Invitación de usuarios", subject="Te invitaron a unirte a U3M", subject_plain="Te invitaron a unirte a U3M",
        preheader="Tienes una invitación para crear tu cuenta en U3M.",
        eyebrow="Invitación", title="Te invitaron a U3M",
        body=["Has recibido una invitación para crear tu cuenta en U3M — Urbano Beat Maker.",
              "Acepta la invitación para activar tu cuenta y definir tu contraseña."],
        cta="Aceptar invitación", url=C, expiry="La invitación caduca en 1 hora.",
        security="si no esperabas esta invitación, puedes ignorar este correo."),
    "magic_link": dict(
        label="5. Enlace de inicio de sesión", subject="Tu enlace para entrar a U3M", subject_plain="Tu enlace para entrar a U3M",
        preheader="Inicia sesión en U3M con un solo clic.",
        eyebrow="Inicio de sesión", title="Entra a tu cuenta",
        body=["Usa el botón para iniciar sesión en U3M sin escribir tu contraseña.",
              "El enlace es personal: no lo compartas con nadie."],
        cta="Iniciar sesión", url=C, expiry="El enlace caduca en 1 hora y solo funciona una vez.",
        security="si no intentaste iniciar sesión, ignora este correo; nadie podrá entrar sin el enlace."),
    "reauthentication": dict(
        label="5b. Código de verificación", subject="{{ .Token }} es tu código de verificación de U3M", subject_plain="Tu código de verificación de U3M",
        preheader="Tu código de verificación de U3M.",
        eyebrow="Verificación", title="Confirma que eres tú",
        body=["Para continuar con una acción sensible en tu cuenta, introduce este código de verificación en U3M:"],
        cta=None, url=None, expiry="El código caduca en 1 hora.",
        security="nunca te pediremos este código por teléfono ni por mensaje. Si no lo solicitaste, ignora este correo."),
    "password_changed_notification": dict(
        label="6. Contraseña restablecida (aviso)", subject="Tu contraseña de U3M fue cambiada", subject_plain="Tu contraseña de U3M fue cambiada",
        preheader="Te confirmamos que la contraseña de tu cuenta en U3M fue cambiada.",
        eyebrow="Aviso de seguridad", title="Tu contraseña fue cambiada",
        body=["Te confirmamos que la contraseña de la cuenta <strong style=\"color:#ffffff;\">{{ .Email }}</strong> se restableció correctamente.",
              "Ya puedes iniciar sesión en U3M con tu nueva contraseña."],
        cta="Ir a U3M", url="{{ .SiteURL }}", fallback=False, expiry=None,
        security="si no hiciste este cambio, recupera tu acceso de inmediato desde «¿Olvidaste tu contraseña?»."),
}

ALLOWED_VARS = {"{{ .ConfirmationURL }}", "{{ .Token }}", "{{ .Email }}", "{{ .NewEmail }}", "{{ .SiteURL }}"}
SAMPLE = {"{{ .ConfirmationURL }}": "https://ncitkqnhgvemawstrhub.supabase.co/auth/v1/verify?token=pkce_8f3c2a1b9d&type=signup&redirect_to=https://etner249.github.io/u3m-demo/",
          "{{ .Token }}": "48213907", "{{ .Email }}": "cliente@ejemplo.com", "{{ .NewEmail }}": "nuevo@ejemplo.com",
          "{{ .SiteURL }}": "https://etner249.github.io/u3m-demo/"}

if __name__ == "__main__":
    os.makedirs(os.path.join(OUT, "dist"), exist_ok=True)
    os.makedirs(os.path.join(OUT, "preview"), exist_ok=True)
    payload = {}
    for key, t in TEMPLATES.items():
        html = email(t)
        open(os.path.join(OUT, "dist", f"{key}.html"), "w").write(html)
        prev = html
        for k, v in SAMPLE.items():
            prev = prev.replace(k, v)
        open(os.path.join(OUT, "preview", f"{key}.html"), "w").write(prev)
        payload[key] = {"subject": t["subject"], "html": html, "label": t["label"]}
    json.dump(payload, open(os.path.join(OUT, "dist", "templates.json"), "w"), ensure_ascii=False)
    print("ok", list(payload))
