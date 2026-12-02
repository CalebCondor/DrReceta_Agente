// src/agent/mail-alert.service.spec.ts
import { MailAlertService } from './mail-alert.service';

// Mismo formato que genera el SDK de Anthropic: mensaje = "<status> <body json>"
const anthropicError = (status: number, body: unknown) =>
  Object.assign(new Error(`${status} ${JSON.stringify(body)}`), {
    status,
    error: body,
  });

describe('MailAlertService.isTokenError', () => {
  it('detecta crédito agotado', () => {
    const e = anthropicError(400, {
      type: 'error',
      error: {
        type: 'invalid_request_error',
        message:
          'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.',
      },
    });
    expect(MailAlertService.isTokenError(e)).toBe(true);
  });

  it('detecta rate limit', () => {
    const e = anthropicError(429, {
      type: 'error',
      error: {
        type: 'rate_limit_error',
        message: 'Number of requests has exceeded your rate limit',
      },
    });
    expect(MailAlertService.isTokenError(e)).toBe(true);
  });

  it('no confunde un modelo retirado con cuota agotada', () => {
    const e = anthropicError(404, {
      type: 'error',
      error: {
        type: 'not_found_error',
        message:
          'model: claude-sonnet-4-5-20250929 was not found. It was retired on 2026-11-30.',
      },
    });
    expect(MailAlertService.isTokenError(e)).toBe(false);
  });
});
