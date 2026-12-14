const aliases = new Map([['/administracion', '/administrador'], ['/admin', '/administrador'], ['/ayuda', '/soporte'], ['/support', '/soporte']]);
const appRoutes = new Set(['/administrador', '/administrador/acceso', '/restaurantes', '/pruebas', '/repartidor', '/privacy', '/aviso-privacidad', '/delete-account']);

export function resolveAppRoute(pathname: string) {
  const path = pathname.replace(/\/+$/, '') || '/';
  const canonical = aliases.get(path) ?? path;
  return { canonical, redirect: canonical !== pathname, kind: canonical === '/' ? 'landing' : canonical === '/soporte' ? 'support' : appRoutes.has(canonical) ? 'app' : 'missing' };
}
