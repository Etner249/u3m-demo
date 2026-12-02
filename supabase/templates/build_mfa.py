"""Genera supabase/functions/_shared/mfa-email.ts con el correo del código 2FA (misma identidad que build.py)."""
import json, sys
from build import email
SITE = "https://etner249.github.io/u3m-demo/"
t = dict(subject_plain="Tu código de seguridad de U3M", preheader="Tu código de seguridad de U3M. Caduca en __MINUTES__ minutos.",
         eyebrow="Verificación en dos pasos", title="Tu código de seguridad",
         body=["Alguien (esperamos que tú) acaba de iniciar sesión en tu cuenta de U3M con la contraseña correcta.",
               "Para completar el acceso, introduce este código en la pantalla de verificación:"],
         cta=None, url=None, expiry="El código es válido durante __MINUTES__ minutos y solo puede usarse una vez.",
         security="nunca compartas este código. El equipo de U3M jamás te lo pedirá. Si no intentaste iniciar sesión, cambia tu contraseña desde Mi cuenta.")
html = email(t).replace("{{ .Token }}", "__CODE__").replace("{{ .SiteURL }}", SITE)
assert "{{" not in html, "quedan variables de Go"
text = ("U3M — URBANO BEAT MAKER\n\nTu código de seguridad: __CODE__\n\n"
        "Introdúcelo en la pantalla de verificación para completar tu inicio de sesión.\n"
        "Es válido durante __MINUTES__ minutos y solo puede usarse una vez.\n\n"
        "Nunca compartas este código. Si no intentaste iniciar sesión, cambia tu contraseña desde Mi cuenta.\n\n" + SITE)
ts = ("// Generado por build_mfa.py — correo del código de verificación en dos pasos (no editar a mano).\n"
      f"export const MFA_EMAIL_SUBJECT = {json.dumps('Tu código de seguridad de U3M', ensure_ascii=False)};\n"
      f"const HTML = {json.dumps(html, ensure_ascii=False)};\n"
      f"const TEXT = {json.dumps(text, ensure_ascii=False)};\n"
      "export function renderMfaEmail(code: string, minutes: number): { html: string; text: string } {\n"
      "  if (!/^\\d{6}$/.test(code)) throw new Error(\"código inválido\");\n"
      "  const fill = (s: string) => s.replaceAll(\"__CODE__\", code).replaceAll(\"__MINUTES__\", String(minutes));\n"
      "  return { html: fill(HTML), text: fill(TEXT) };\n}\n")
open(sys.argv[1], "w").write(ts)
open("preview/mfa_code.html","w").write(html.replace("__CODE__","482913").replace("__MINUTES__","5"))
print("ok", len(html)//1024, "KB")
