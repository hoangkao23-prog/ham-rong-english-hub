/**
 * Hàm Rồng English Hub — Curriculum Registry & Data Loader
 * Extensible across Grades 10, 11, and 12 via `data/grades.json`.
 */

const unitCache = new Map();
let gradesCache = null;

export async function loadGradesRegistry() {
  if (gradesCache) return gradesCache;
  const res = await fetch('data/grades.json', { cache: 'no-cache' });
  if (!res.ok) {
    throw new Error(`Không thể tải danh mục chương trình (HTTP ${res.status})`);
  }
  gradesCache = await res.json();
  return gradesCache;
}

export async function loadUnitData(dataFile) {
  if (unitCache.has(dataFile)) return unitCache.get(dataFile);
  const res = await fetch(dataFile, { cache: 'no-cache' });
  if (!res.ok) {
    throw new Error(`Không thể tải dữ liệu bài học ${dataFile} (HTTP ${res.status})`);
  }
  const data = await res.json();
  unitCache.set(dataFile, data);
  return data;
}
