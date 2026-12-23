/** What `vite-plugins/showcase.ts` puts behind this name. */
declare module 'virtual:showcase' {
  // An ambient module cannot import by a relative path; `import()` types are the way.
  /* eslint-disable @typescript-eslint/consistent-type-imports */
  export const showcaseRouteEntries: import('./config/showcase-shell').ShowcaseShell['showcaseRouteEntries'];
  export const ShowcaseMenu: import('./config/showcase-shell').ShowcaseShell['ShowcaseMenu'];
  export const ShowcaseSubmittalPanel: import('./config/showcase-shell').ShowcaseShell['ShowcaseSubmittalPanel'];
}
