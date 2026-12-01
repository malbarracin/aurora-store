import { ErrorSchema, type Error as ApiError } from '@aurora/contracts';

export class ApiRequestError extends Error {
  constructor(public readonly status: number, public readonly apiError?: ApiError) {
    super(apiError?.message ?? `La API respondió con estado ${status}`);
    this.name = 'ApiRequestError';
  }
}

export async function getHealth(): Promise<boolean> {
  const baseUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
  const response = await fetch(new URL('/health', baseUrl), { cache: 'no-store', signal: AbortSignal.timeout(3000) });
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => undefined);
    const parsed = ErrorSchema.safeParse(body);
    console.error(JSON.stringify({
      level: 'error',
      message: 'Error al consultar la salud de la API',
      correlationId: parsed.success ? parsed.data.correlationId : null,
      context: { app: 'admin', method: 'GET', path: '/health', status: response.status },
    }));
    throw new ApiRequestError(response.status, parsed.success ? parsed.data : undefined);
  }
  const body: unknown = await response.json();
  return typeof body === 'object' && body !== null && 'status' in body && body.status === 'ok';
}
