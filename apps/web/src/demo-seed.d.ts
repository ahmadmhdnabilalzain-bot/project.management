/** The example data as `vite-plugins/showcase.ts` gives it; read it with `resolveSeed`. */
declare module 'demo-seed:*' {
  const data: unknown;
  // A declaration of what the plugin's module gives: it has a default export.
  // eslint-disable-next-line no-restricted-exports
  export default data;
}
declare module '*.yaml' {
  const data: unknown;
  // A declaration of what the plugin's module gives: it has a default export.
  // eslint-disable-next-line no-restricted-exports
  export default data;
}
