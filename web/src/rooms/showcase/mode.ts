// Only the isolated, examples-only site has a public presentation.
export const jury = import.meta.env.MODE === 'jury' && import.meta.env.VITE_DATA_MODE === 'examples';
