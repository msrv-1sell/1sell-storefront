import { lstatSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const locales = ['ru', 'en'] as const
const textFields = ['additional_data', 'on_switch', 'on_expiry', 'retention', 'export_instructions'] as const
const flags = ['saas', 'self_hosted', 'ai_ready'] as const
const keys = ['schema_version', 'id', 'version', 'storage', ...flags, ...textFields]
const idPattern = /^[a-z0-9][a-z0-9._-]{0,95}$/
const versionPattern = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/
const plainCharacters = /^[\p{L}\p{M}\p{N} .,!?'+&"·–—‑«»“”’-]+$/u
const unsafeText = /(?<![\p{L}\p{N}_])(?:[\p{L}\p{N}_-]+\.[\p{L}\p{Nl}\p{No}]{2,}(?![\p{L}\p{N}_])|(?:password|passwd|secret|token|bearer|api[-_ ]?key|пароль|токен)(?![\p{L}\p{N}_])|(?:sk|pk|ghp|github[-_]pat|xox[bp])[-_]|[A-Za-z0-9_-]{32,}(?![\p{L}\p{N}_]))/iu

function objectWithKeys(value: unknown, expected: readonly string[]): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  return Object.keys(value).length === expected.length && expected.every(key => Object.prototype.hasOwnProperty.call(value, key))
}

function plainText(value: unknown) {
  if (typeof value !== 'string' || value !== value.trim() || !value || [...value].length > 1200 ||
      /[\p{C}\p{Z}]/u.test(value.replace(/ /g, ''))) return false
  const normalized = value.normalize('NFKC')
  return plainCharacters.test(normalized) && !unsafeText.test(normalized)
}

function validate(bytes: Uint8Array) {
  if (bytes.length > 64 * 1024) throw new Error('Manifest exceeds 64 KiB')
  const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  const data: unknown = JSON.parse(source, (key, value, context?: { source?: string }) => {
    if (key === 'schema_version' && context?.source !== '1') throw new Error('Expected integer schema version 1')
    return value
  })
  if (!objectWithKeys(data, keys) || data.schema_version !== 1) throw new Error('Invalid manifest fields')
  if (typeof data.id !== 'string' || data.id !== data.id.trim() || !idPattern.test(data.id)) throw new Error('Invalid GitSell ID')
  const version = typeof data.version === 'string' ? data.version : ''
  const match = versionPattern.exec(version)
  if (version.length > 80 || match?.[0] !== version || match[4]?.split('.').some(part => /^0[0-9]+$/.test(part))) {
    throw new Error('Invalid GitSell version')
  }
  if (!flags.every(key => typeof data[key] === 'boolean')) throw new Error('Expected boolean flags')
  if (!['core_only', 'external', 'unknown'].some(value => value === data.storage)) throw new Error('Unknown storage')
  for (const field of textFields) {
    const translations = data[field]
    if (!objectWithKeys(translations, locales) || !locales.every(locale => plainText(translations[locale]))) {
      throw new Error(`Invalid disclosure text in ${field}`)
    }
  }

  // With the full shape checked, any excess member in valid JSON is a duplicate.
  // Read complete string tokens so escaped quotes or colons in values are skipped.
  const keyCount = [...source.matchAll(/"(?:[^"\\]|\\[\s\S])*"(\s*:)?/g)].filter(token => token[1]).length
  if (keyCount !== keys.length + textFields.length * locales.length) throw new Error('Duplicate JSON member')
  return data
}

const manifestPath = resolve(__dirname, '../1sell.storefront.json')
const bytes = readFileSync(manifestPath)
const baseline = JSON.parse(bytes.toString('utf-8'))
const asBytes = (value: unknown) => Buffer.from(JSON.stringify(value))

test('the 1sell Storefront release has a valid independent GitSell manifest', () => {
  const pkg = JSON.parse(readFileSync(resolve(__dirname, '../package.json'), 'utf-8'))
  expect(lstatSync(manifestPath).isFile()).toBe(true)
  expect(validate(bytes)).toMatchObject({
    id: '1sell-storefront', version: pkg.version, saas: true, self_hosted: true, ai_ready: true, storage: 'core_only',
  })
  expect(baseline.id).toBe(pkg.name)
})

test.each([
  { schema_version: true }, { saas: 'true' }, { storage: 'database' }, { verified: false },
  { id: 'other app' }, { version: '0.1.0-01' },
  { on_switch: { ru: 'Текст без перевода.' } },
  { retention: { ru: 'Текст.', en: 'See example.test.' } },
  { additional_data: { ru: 'Текст.', en: 'Server API (BFF).' } },
  { on_expiry: { ru: 'Токен хранится.', en: 'Text.' } },
  { export_instructions: { ru: 'Текст.', en: 'a '.repeat(601).trim() } },
])('rejects invalid manifest data %#', overrides => {
  expect(() => validate(asBytes({ ...baseline, ...overrides }))).toThrow()
})

test('rejects duplicate keys, non-integer schema literals, invalid UTF-8 and oversized files', () => {
  const compact = JSON.stringify(baseline)
  expect(() => validate(Buffer.from(compact.replace('{"schema_version":1', '{"schema_version":1.0')))).toThrow('integer')
  expect(() => validate(Buffer.from(compact.replace('{"schema_version":1', '{"schema_version":1,"id":"earlier"')))).toThrow('Duplicate')
  expect(() => validate(Buffer.from(compact.replace('"ru":', '"\\u0072u":"earlier","ru":')))).toThrow('Duplicate')
  expect(() => validate(Buffer.concat([bytes, Buffer.from([0xff])]))).toThrow()
  expect(() => validate(Buffer.concat([bytes, Buffer.alloc(65536, 32)]))).toThrow('64 KiB')
})
