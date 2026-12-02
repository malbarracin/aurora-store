import { resolve } from 'node:path';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // La salida `standalone` solo se pide al construir la imagen (el Dockerfile define NEXT_OUTPUT):
  // en Windows necesita permiso para crear enlaces simbólicos y rompería `pnpm build` en local.
  output: process.env.NEXT_OUTPUT === 'standalone' ? 'standalone' : undefined,
  // Raíz del monorepo: Next sigue desde ahí los archivos de los paquetes del workspace.
  outputFileTracingRoot: resolve(__dirname, '../..'),
};

export default nextConfig;
