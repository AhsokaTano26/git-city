import type { Landmark } from './roles.ts'

// Street-map symbols use the same silhouettes as the rooflines.
export const symbols: Record<Landmark, string> = {
  market: 'M2 8h16L10 2ZM4 11v4m4-4v4m4-4v4m4-4v4M2 18h16',
  records: 'M3 3h14v5H3ZM4 8v9h12V8m-8 4h4',
  bureau: 'M3 18V3h14v15M1 18h18M7 7h1m4 0h1M7 11h1m4 0h1m-5 7v-3h4v3',
  hall: 'M2 18h16M3 16h14M5 13.7V9m5 4.7V9m5 4.7V9M1.6 6.7 10 2l8.4 4.7Z',
  station: 'M4 4q0-2 6-2t6 2v9q0 2-2 2H6q-2 0-2-2ZM4 9h12M7 15l-2.5 3M13 15l2.5 3M7 12h.2m5.6 0h.2',
  clinic: 'M7.3 2h5.4v5.3H18v5.4h-5.3V18H7.3v-5.3H2V7.3h5.3Z',
  works: 'M2 17V3h3v7l6-3.8V10l7-3.8V17ZM5 13.6h1m3.5 0h1m3.5 0h1',
  radio:
    'M6.7 18 10 7l3.3 11M8 15h4M6 4q-2.8 3 0 6M14 4q2.8 3 0 6M3.3 1.8q-4.8 5.2 0 10.4M16.7 1.8q4.8 5.2 0 10.4M10 6a1 1 0 1 0 .01 0',
  post: 'M2 4h16v12H2ZM2.4 4.7 10 11l7.6-6.3',
  registry: 'M3 18q.2-6 7-6t7 6M10 2a3.5 3.5 0 1 0 .01 0Z',
  forum: 'M2 3h16v11H9l-5 4v-4H2ZM6 7h8m-8 3.4h5',
}
