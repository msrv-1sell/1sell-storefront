export type Store = { hostname: string | null; tenantId: string }

function normalizeHost(host: string) {
  if (host.trim() !== host) return null
  const match = /^([a-z0-9.-]+?)\.?(?::([0-9]{1,5}))?$/i.exec(host)
  if (match?.[2] && Number(match[2]) > 65535) return null
  const hostname = match?.[1].toLowerCase()
  if (!hostname || hostname.length > 253 ||
      !hostname.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    return null
  }
  return hostname
}

export function resolveStore(host: string | string[] | null | undefined): Store | null {
  const config = process.env.SAAS_VERIFIED_DOMAINS
  if (config === undefined) {
    if (process.env.SAAS_SELF_SERVICE_DOMAIN) return null
    return { hostname: null, tenantId: process.env.CORE_TENANT_ID || 'default' }
  }

  const value = Array.isArray(host) && host.length === 1 ? host[0] : host
  const hostname = typeof value === 'string' ? normalizeHost(value) : null
  if (!hostname) return null

  try {
    const domains = JSON.parse(config)
    if (domains && typeof domains === 'object' && !Array.isArray(domains) &&
        Object.prototype.hasOwnProperty.call(domains, hostname)) {
      const tenantId = domains[hostname]
      if (typeof tenantId === 'string' && tenantId.trim()) return { hostname, tenantId }
    }
  } catch {
    // Invalid configuration must fail closed.
  }
  return null
}

export async function resolveStoreWithCore(host: string | string[] | null | undefined): Promise<Store | null> {
  const configured = resolveStore(host)
  if (configured) return configured

  const zone = process.env.SAAS_SELF_SERVICE_DOMAIN
  const base = process.env.CORE_API_BASE_URL
  const value = Array.isArray(host) && host.length === 1 ? host[0] : host
  const hostname = typeof value === 'string' ? normalizeHost(value) : null
  if (!zone || !base || !hostname?.endsWith(`.${zone}`) || hostname.slice(0, -zone.length - 1).includes('.')) {
    return null
  }

  try {
    const url = new URL('/internal/v1/storefront/lookup', base)
    url.searchParams.set('hostname', hostname)
    const response = await fetch(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(3000) })
    if (!response.ok) return null
    const { tenant_id: tenantId } = await response.json()
    return typeof tenantId === 'string' && tenantId ? { hostname, tenantId } : null
  } catch {
    return null
  }
}
