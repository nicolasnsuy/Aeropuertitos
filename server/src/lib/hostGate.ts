// Turno compartido por host para las APIs de ADS-B (Fase 29).
//
// adsb.fi y adsb.lol limitan a ~1 pedido por segundo por IP. Con cuatro
// aeropuertos cada uno pidiendo cada 5 s al mismo tiempo, los dos
// respondian 429/403 y el mapa quedaba sin aviones. Todos los pollers
// pasan por esta compuerta: separa los pedidos a un mismo host y, si el
// host contesta que paremos (429/403/503), espera lo que diga
// Retry-After o un retroceso que se duplica (15 s ... 10 min).

export const GATE_SPACING_MS = 1100;
export const BACKOFF_MIN_MS = 15_000;
export const BACKOFF_MAX_MS = 600_000;
// Si el turno queda mas lejos que esto, el host se saltea (se prueba
// el otro) en vez de esperar.
export const GATE_SKIP_MS = 4_000;
// Retry-After se respeta entero hasta un dia: adsb.lol corta por cupo
// diario y pide esperar horas (Fase 30).
export const RETRY_AFTER_MAX_MS = 24 * 3_600_000;

export class HostGate {
  private next = new Map<string, number>();
  private backoff = new Map<string, number>();

  constructor(private spacingMs = GATE_SPACING_MS, private now: () => number = Date.now) {}

  // Espera que falta para que el host acepte otro pedido.
  waitMs(host: string): number {
    return Math.max(0, (this.next.get(host) ?? 0) - this.now());
  }

  // Reserva el proximo turno del host y devuelve cuanto esperar.
  reserve(host: string): number {
    const t = Math.max(this.now(), this.next.get(host) ?? 0);
    this.next.set(host, t + this.spacingMs);
    return t - this.now();
  }

  // El host pidio que paremos. Devuelve la espera aplicada.
  penalize(host: string, retryAfterSec?: number | null): number {
    const prev = this.backoff.get(host);
    const b = prev ? Math.min(BACKOFF_MAX_MS, prev * 2) : BACKOFF_MIN_MS;
    this.backoff.set(host, b);
    const wait = retryAfterSec && retryAfterSec > 0 ? Math.min(RETRY_AFTER_MAX_MS, retryAfterSec * 1000) : b;
    this.next.set(host, Math.max(this.next.get(host) ?? 0, this.now() + wait));
    return wait;
  }

  ok(host: string): void {
    this.backoff.delete(host);
  }
}

export const adsbGate = new HostGate();

// Cupo de pedidos en 24 h moviles (Fase 30). adsb.lol permite ~500 por dia
// y por IP sin clave; pasado eso contesta 429 hasta el dia siguiente. Con
// un pedido cada 10 s el cupo se iba en una hora. adsb.lol queda como
// respaldo de adsb.fi y nunca pasa de su presupuesto.
export class DailyBudget {
  private times: number[] = [];
  constructor(readonly limit: number, private now: () => number = Date.now) {}

  private prune(): void {
    const cut = this.now() - 24 * 3_600_000;
    while (this.times.length && this.times[0] <= cut) this.times.shift();
  }

  left(): number {
    this.prune();
    return Math.max(0, this.limit - this.times.length);
  }

  // Gasta un pedido si queda cupo.
  take(): boolean {
    if (this.left() <= 0) return false;
    this.times.push(this.now());
    return true;
  }
}

// ADSBLOL_DAILY: presupuesto diario (450 sin clave; con clave ad hoc ~950,
// de feeder ~7000). ADSBLOL_KEY va en el header x-api-key.
export function adsbLolDaily(raw: string | undefined): number {
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n > 0 ? n : 450;
}
export const adsbLolBudget = new DailyBudget(adsbLolDaily(process.env.ADSBLOL_DAILY));
export const ADSBLOL_KEY = process.env.ADSBLOL_KEY?.trim() || null;

export class HttpError extends Error {
  constructor(public status: number, public retryAfterSec: number | null) {
    super(`HTTP ${status}`);
  }
}

// Codigos con los que un host nos pide que bajemos el ritmo.
export const isThrottle = (status: number) => status === 429 || status === 403 || status === 503;

// Segundos a esperar segun los headers de un rechazo. adsb.lol sin cupo no
// manda Retry-After sino x-ratelimit-remaining: 0 y x-ratelimit-reset (s
// hasta que vuelve el cupo); sin esto se reintentaba cada 10 min todo el dia.
export function retryAfterSec(get: (name: string) => string | null): number | null {
  const ra = Number(get("retry-after"));
  if (Number.isFinite(ra) && ra > 0) return ra;
  const left = get("x-ratelimit-remaining");
  const reset = Number(get("x-ratelimit-reset"));
  if (left != null && Number(left.split(",")[0]) === 0 && Number.isFinite(reset) && reset > 0) return reset;
  return null;
}
