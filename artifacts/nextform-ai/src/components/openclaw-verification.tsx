import React from "react";

type Verification = {
  authentication?: "verified" | "rejected" | "not_verified";
  advertisedAlias?: string | null;
};

export function OpenClawVerification({ state, t }: {
  state?: Verification;
  t: (it: string, es: string) => string;
}) {
  return (
    <dl className="grid gap-2 text-sm sm:grid-cols-2" data-testid="openclaw-verification-levels" aria-live="polite">
      <dt>{t('Autenticazione Gateway', 'Autenticación del Gateway')}</dt>
      <dd>{state?.authentication === 'verified'
        ? t('Verificata', 'Verificada')
        : state?.authentication === 'rejected'
          ? t('Rifiutata', 'Rechazada') : t('Non verificata', 'No verificada')}</dd>
      <dt>{t('Alias esposto dal catalogo', 'Alias publicado en el catálogo')}</dt>
      <dd>{state?.advertisedAlias || t('Non verificato', 'No verificado')}</dd>
      <dt>{t('Risposta del modello', 'Respuesta del modelo')}</dt>
      <dd>{t('Non verificata: salute e catalogo non provano una risposta del modello.', 'No verificada: la salud y el catálogo no demuestran una respuesta del modelo.')}</dd>
    </dl>
  );
}
