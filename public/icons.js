const paths = {
  logo: 'M13 2 4 14h7l-1 8 10-12h-8l1-8Z',
  today: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  goals: 'M5 22V3m0 1c5-4 9 4 15 0v11c-6 4-10-4-15 0',
  habits: 'M12 22a9 9 0 1 1 9-9m-2-7-7 8-3-3m10 5v6m-3-3h6',
  study: 'M12 7c-3-3-6-3-9-2v14c3-1 6-1 9 2m0-14c3-3 6-3 9-2v14c-3-1-6-1-9 2m0-14v14',
  training: 'm6 5-3 3 13 13 3-3M8 3 3 8m13 13 5-5M9 15l6-6m3-6 3 3-4 4m-7 7-4 4-3-3',
  food: 'M7 3v6m-3-6v6a3 3 0 0 0 6 0V3M7 12v9m13 0V3c-4 2-5 7-4 11h4',
  steps: 'M7 3C4 3 3 6 3 9c0 2 1 3 3 3s3-2 3-4c0-3 0-5-2-5Zm-3 12v1a2 2 0 0 0 4 0v-2m9-6c-2 0-2 2-2 5 0 2 1 4 3 4s3-1 3-3c0-3-1-6-4-6Zm-1 11v1a2 2 0 0 0 4 0v-1',
  water: 'M12 2C9 6 5 10 5 14a7 7 0 0 0 14 0c0-4-4-8-7-12Zm-3 12a3 3 0 0 0 3 3',
  switchProfile: 'M4 8h15m-4-4 4 4-4 4m5 4H5m4-4-4 4 4 4',
  tasks: 'M9 5h11M9 12h11M9 19h11M3 5l1 1 2-2M3 12l1 1 2-2M3 19l1 1 2-2',
  analysis: 'M3 3v18h18M7 16v-4m5 4V7m5 9v-6',
  history: 'M3 12a9 9 0 1 0 2-6m-2-3v5h5m4-2v6l4 2',
  settings: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm0-6v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2',
  left: 'm14 6-6 6 6 6', right: 'm10 6 6 6-6 6', arrow: 'M4 12h15m-6-6 6 6-6 6',
  plus: 'M12 5v14M5 12h14', clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 4v5l3 2',
  play: 'm9 5 11 7-11 7V5Z', pause: 'M9 5v14m6-14v14', stop: 'M6 6h12v12H6z',
  fire: 'M13 2c2 5 3 6 5 8a7 7 0 1 1-12 3c0-2 1-3 2-4 0 5 4 3 4 0 0-2-1-4 1-7Z',
  protein: 'm12 2 9 5v10l-9 5-9-5V7l9-5Zm0 10 9-5m-9 5L3 7m9 5v10',
  calendar: 'M4 6h16v15H4zM8 3v6m8-6v6M4 11h16',
  check: 'm5 12 4 4 10-10', close: 'm6 6 12 12M18 6 6 18',
  bell: 'M5 17h14l-2-3V9a5 5 0 0 0-10 0v5l-2 3Zm5 3a2 2 0 0 0 4 0',
  edit: 'm5 15 11-11 4 4L9 19l-5 1 1-5Zm9-9 4 4',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
};
export function icon(name, size = 20) {
  return '<svg aria-hidden="true" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="' + (paths[name] || paths.today) + '"/></svg>';
}
