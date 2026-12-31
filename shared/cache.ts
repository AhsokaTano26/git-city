/** A smaller incoming budget also applies to entries saved under the previous budget. */
export function boundedSet<K, V>(cache: Map<K, V>, key: K, value: V, limit: number) {
  if (limit <= 0) {
    cache.clear()
    return
  }
  cache.delete(key)
  while (cache.size >= limit) cache.delete(cache.keys().next().value!)
  cache.set(key, value)
}
