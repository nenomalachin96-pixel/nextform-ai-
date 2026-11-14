import React from "react";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { OpenClawVerification } from "../src/components/openclaw-verification";

for (const language of ["it", "es"]) {
  const t = (it: string, es: string) => language === "it" ? it : es;
  for (const authentication of ["verified", "rejected", "not_verified"] as const) {
    const html = renderToStaticMarkup(<OpenClawVerification
      state={{ authentication, advertisedAlias: authentication === "verified" ? "openclaw/default" : null }} t={t} />);
    assert.ok(html.includes(t("Autenticazione Gateway", "Autenticación del Gateway")));
    assert.ok(html.includes(t("Risposta del modello", "Respuesta del modelo")));
    assert.ok(html.includes(t("Non verificata: salute e catalogo", "No verificada: la salud y el catálogo")));
    assert.ok(html.includes(authentication === "verified" ? t("Verificata", "Verificada")
      : authentication === "rejected" ? t("Rifiutata", "Rechazada") : t("Non verificata", "No verificada")));
    assert.ok(html.includes('aria-live="polite"'));
  }
  const empty = renderToStaticMarkup(<OpenClawVerification t={t} />);
  assert.ok(empty.includes(t("Non verificato", "No verificado")));
}
console.log("PASS: rendered IT/ES auth states and alias never claim model readiness, including missing status");
