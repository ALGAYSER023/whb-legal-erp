/**
 * مخزن بايتات في الذاكرة — للاختبارات ولمنسوب سطح المكتب.
 * العقد نفسه الذي تنفذه IndexedDB في التطبيق.
 */
export function createMemoryStore(initial = new Map()) {
  const map = new Map(initial);
  return {
    map,
    async get(key) {
      const value = map.get(key);
      return value ? value.slice() : null;
    },
    async put(key, bytes) {
      map.set(key, bytes);
    },
    async delete(key) {
      map.delete(key);
    },
    async keys() {
      return [...map.keys()];
    },
  };
}
