import { getHealth } from '../lib/api-client';

export default async function Home() {
  const available = await getHealth().catch(() => false);
  return <main className="mx-auto max-w-2xl p-8"><h1 className="text-3xl font-bold">Administración de Aurora Store</h1><p className="mt-4">Estamos preparando el panel de administración.</p><p className="mt-4">Estado de la API: {available ? 'disponible' : 'no disponible'}</p></main>;
}
