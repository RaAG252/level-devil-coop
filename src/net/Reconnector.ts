export interface ReconnectorOptions {
  /** Tiempo total durante el que se intenta recuperar la partida. */
  windowMs: number;
  /** Espera entre un intento fallido y el siguiente. */
  retryMs: number;
  attempt: () => void;
  onTick: (secondsLeft: number) => void;
  onGiveUp: () => void;
}

/**
 * Insiste en reconectar hasta que se consigue o se agota el plazo. El plazo es único: un intento
 * fallido nunca lo reinicia, ni lanza dos reintentos a la vez aunque avise del fallo varias veces.
 */
export class Reconnector {
  private readonly options: ReconnectorOptions;
  private deadlineMs = 0;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;

  constructor(options: ReconnectorOptions) {
    this.options = options;
  }

  public get active(): boolean {
    return this.ticker !== null;
  }

  public start(): void {
    if (this.active) return;
    this.deadlineMs = Date.now() + this.options.windowMs;
    this.ticker = setInterval(() => {
      const left = Math.max(0, Math.ceil((this.deadlineMs - Date.now()) / 1000));
      if (left > 0) {
        this.options.onTick(left);
        return;
      }
      this.stop();
      this.options.onGiveUp();
    }, 1000);
    this.options.attempt();
  }

  public attemptFailed(): void {
    if (!this.active || this.retry !== null) return;
    this.retry = setTimeout(() => {
      this.retry = null;
      this.options.attempt();
    }, this.options.retryMs);
  }

  public stop(): void {
    if (this.ticker !== null) clearInterval(this.ticker);
    if (this.retry !== null) clearTimeout(this.retry);
    this.ticker = null;
    this.retry = null;
  }
}
