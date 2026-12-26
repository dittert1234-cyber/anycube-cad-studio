declare module 'replicad-opencascadejs/src/replicad_single.js' {
  const initializeOpenCascade: (options?: { locateFile?: (file: string) => string }) => Promise<unknown>;
  export default initializeOpenCascade;
}
