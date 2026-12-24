/**
 * De krachttraining waar je nu mee bezig bent.
 *
 * Staat op het apparaat en niet alleen in het scherm: tijdens een training ga
 * je even naar een ander tabblad, en een telefoon gooit een app die op de
 * achtergrond staat gewoon weg. De klok en de afgevinkte sets moeten dat
 * overleven.
 *
 * { startedAt, stoppedAt|null, dayId?, date?, timeOfDay?, formSets?, notes? }
 */
const KEY = "tc-kracht-bezig";

/** Langer dan dit was je niet aan het trainen, maar vergat je te stoppen. */
export const MAX_MINUTEN = 240;

export function krachtBezig() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    return Number.isFinite(s?.startedAt) ? s : null;
  } catch {
    return null;
  }
}

export function bewaarKracht(sessie) {
  try { localStorage.setItem(KEY, JSON.stringify(sessie)); } catch { /* geen opslag: dan alleen in het scherm */ }
}

export function wisKracht() {
  try { localStorage.removeItem(KEY); } catch { /* geen opslag */ }
}

/** Begint de klok, tenzij er al een training loopt. */
export function startKracht() {
  const nu = krachtBezig() || { startedAt: Date.now(), stoppedAt: null };
  bewaarKracht(nu);
  return nu;
}

/** Hele minuten van start tot stop, of null als de klok is blijven lopen. */
export function minutenVan({ startedAt, stoppedAt }) {
  const min = Math.max(1, Math.round((stoppedAt - startedAt) / 60000));
  return min > MAX_MINUTEN ? null : min;
}
